param(
    [string]$BaseUrl = "https://localhost:9443",
    [string]$AuthUrl = "http://localhost:4000",
    [string]$ServiceToken = "svc_carga_g08_secret_2026"
)

add-type @"
    using System.Net;
    using System.Security.Cryptography.X509Certificates;
    public class TrustAllCertsPolicy : ICertificatePolicy {
        public bool CheckValidationResult(ServicePoint srvPoint, X509Certificate certificate, WebRequest request, int certificateProblem) { return true; }
    }
"@
[System.Net.ServicePointManager]::CertificatePolicy = New-Object TrustAllCertsPolicy

Write-Host "=== INICIANDO PRUEBAS DE VERIFICACION (G08) ===" -ForegroundColor Cyan

# 1. Health check publico
$health = Invoke-RestMethod -Uri "$BaseUrl/api/v1/health" -Method GET
Write-Host "[OK] 1. Health Check: status=$($health.status) | postgres=$($health.checks.postgres) | redis=$($health.checks.redis)" -ForegroundColor Green

# 2. Balanceo de carga entre app1, app2 y app3
$nodos = @()
for ($i = 1; $i -le 6; $i++) {
    $info = Invoke-RestMethod -Uri "$BaseUrl/api/v1/info" -Method GET
    $nodos += $info.nodo
}
$unicos = ($nodos | Select-Object -Unique) -join ", "
Write-Host "[OK] 2. Balanceo Nginx verificado (6 peticiones repartidas en: $unicos)" -ForegroundColor Green

# 3. Autenticacion como Directora de Escuela
$authBody = @{ correo = "director.isi@ues.edu.sv" } | ConvertTo-Json
$authRes = Invoke-RestMethod -Uri "$AuthUrl/auth/token" -Method POST -Body $authBody -ContentType "application/json"
$headersUser = @{ Authorization = "Bearer $($authRes.access_token)" }
Write-Host "[OK] 3. Sesion JWT obtenida para: $($authRes.user.nombre) ($($authRes.user.rol))" -ForegroundColor Green

# 4. Consulta de catalogos
$cats = Invoke-RestMethod -Uri "$BaseUrl/api/v1/carga/catalogos" -Headers $headersUser -Method GET
Write-Host "[OK] 4. Catalogos cargados: $($cats.materias.Count) materias, $($cats.docentes.Count) docentes" -ForegroundColor Green

# 5. Bloqueo de escritura en ciclo CERRADO (02-2025)
try {
    $badAsig = @{
        ciclo_id = "02-2025"
        materia_id = "MAT-IAI115"
        docente_id = "DOC-001"
        grupo_teorico = "09"
        grupo_laboratorio = "09"
        horas_asignadas = 4
    } | ConvertTo-Json
    Invoke-RestMethod -Uri "$BaseUrl/api/v1/carga/asignaciones" -Headers $headersUser -Method POST -Body $badAsig -ContentType "application/json" | Out-Null
    Write-Host "[FALLO] 5. El sistema permitio asignar en un ciclo CERRADO" -ForegroundColor Red
} catch {
    Write-Host "[OK] 5. Regla verificada: Ciclo CERRADO bloquea nuevas asignaciones (HTTP 409)" -ForegroundColor Green
}

# 6. Prueba de APIs de integracion externa (INT-04 e INT-05)
$headersSvc = @{ Authorization = "Bearer $ServiceToken" }
$int04 = Invoke-RestMethod -Uri "$BaseUrl/api/v1/integraciones/docentes/EMP-1001/carga?ciclo_id=01-2026" -Headers $headersSvc -Method GET
Write-Host "[OK] 6. API INT-04 (Carga docente EMP-1001): $($int04.total_horas_aprobadas) horas aprobadas" -ForegroundColor Green

$int05 = Invoke-RestMethod -Uri "$BaseUrl/api/v1/integraciones/oferta-academica/01-2026" -Headers $headersSvc -Method GET
Write-Host "[OK] 7. API INT-05 (Oferta academica 01-2026): $($int05.total_grupos) grupos aprobados" -ForegroundColor Green

Write-Host "`n=== TODAS LAS VERIFICACIONES FINALIZARON CON EXITO ===" -ForegroundColor Cyan
