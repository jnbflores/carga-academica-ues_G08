param(
    [Parameter(Mandatory=$true)]
    [ValidateSet("intranet", "internet", "down", "logs")]
    [string]$Modo
)

$ErrorActionPreference = "Stop"
$DeployDir = Join-Path $PSScriptRoot "..\deploy"
$RootDir = Join-Path $PSScriptRoot ".."
Set-Location $DeployDir

if ($Modo -eq "down") {
    Write-Host "Deteniendo servicios de Carga Académica..." -ForegroundColor Yellow
    docker compose -f docker-compose.yml -f docker-compose.intranet.yml down
    exit 0
}

if ($Modo -eq "logs") {
    docker compose -f docker-compose.yml -f docker-compose.intranet.yml logs -f --tail=50
    exit 0
}

# Asegurar deploy/.env
if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Creado deploy/.env desde .env.example" -ForegroundColor Cyan
}

$ComposeArgs = @("-f", "docker-compose.yml")

if ($Modo -eq "intranet") {
    Copy-Item "env\.env.intranet.example" "env\.env" -Force
    Write-Host "Entorno configurado en modo INTRANET (VPN / Pruebas locales)" -ForegroundColor Green
    $ComposeArgs += @("-f", "docker-compose.intranet.yml")
}
elseif ($Modo -eq "internet") {
    Copy-Item "env\.env.internet.example" "env\.env" -Force
    Write-Host "Entorno configurado en modo INTERNET (Campus / Producción)" -ForegroundColor Green
}

docker compose @ComposeArgs up -d --build

# Esperar a que PostgreSQL esté listo para aceptar conexiones
Write-Host "Verificando disponibilidad de PostgreSQL..." -ForegroundColor Cyan
$MaxIntentos = 20
for ($i = 1; $i -le $MaxIntentos; $i++) {
    $null = docker compose @ComposeArgs exec -T postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' 2>$null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 2
}

# Aplicar esquema y datos semilla idempotentes en UTF-8 puro (sin pipes de PowerShell)
$SchemaFile = Get-ChildItem -Path (Join-Path $RootDir "database") -Filter "*schema*.sql" -Recurse | Select-Object -First 1
$SeedFile = Join-Path $RootDir "database\seed\01_seed.sql"

if ($SchemaFile -and (Test-Path $SeedFile)) {
    Write-Host "Sincronizando esquema y datos base (UTF-8)..." -ForegroundColor Cyan
    docker compose @ComposeArgs cp $SchemaFile.FullName postgres:/tmp/schema.sql
    docker compose @ComposeArgs cp $SeedFile postgres:/tmp/01_seed.sql
    docker compose @ComposeArgs exec -T postgres sh -c 'PGCLIENTENCODING=UTF8 psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/schema.sql && PGCLIENTENCODING=UTF8 psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/01_seed.sql'
}

Write-Host "`nServicios activos. Accede en: https://localhost:9443 (o https://10.77.8.10:9443 en VPN)" -ForegroundColor Cyan