const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'secreto_compartido_ecosistema_ues_2026';

app.use(cors());
app.use(express.json());

const USUARIOS_DEMO = [
  {
    sub: 'USR-ADMIN-01',
    nombre: 'Administrador Académico G08',
    correo: 'admin@ues.edu.sv',
    rol: 'ADMIN',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
  {
    sub: 'USR-VIC-01',
    nombre: 'Ing. Roberto Morales (Vicedecano FIA)',
    correo: 'vicedecano.fia@ues.edu.sv',
    rol: 'VICEDECANO',
    facultad_id: 'FAC-ING',
    escuela_id: null,
  },
  {
    sub: 'USR-DIR-01',
    nombre: 'Ing. Laura Martínez (Directora EISI)',
    correo: 'director.isi@ues.edu.sv',
    rol: 'DIRECTOR',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
  {
    sub: 'DOC-001',
    nombre: 'Ing. Carlos Alberto Méndez',
    correo: 'carlos.mendez@ues.edu.sv',
    rol: 'DOCENTE',
    facultad_id: 'FAC-ING',
    escuela_id: 'ESC-ISI',
  },
];

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mock-ecosistema-ues' });
});

app.get('/usuarios', (_req, res) => {
  res.json(USUARIOS_DEMO);
});

app.post('/auth/token', (req, res) => {
  const { correo } = req.body;
  const user = USUARIOS_DEMO.find((u) => u.correo === correo) || USUARIOS_DEMO[0];
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '8h' });
  res.json({ access_token: token, user });
});

app.listen(PORT, () => {
  console.log(`[mock-ecosistema] Simulador IdP UES activo en puerto ${PORT}`);
});