const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const Database = require('better-sqlite3');
const db = require('../db');
const { logAudit } = require('../utils/auditLogger');

const ROOT_DIR = path.join(__dirname, '..');
const BACKUP_DIR = path.join(ROOT_DIR, 'backups');
const DB_PATH = path.join(ROOT_DIR, 'database', 'simajar.db');
const UPLOADS_DIR = path.join(ROOT_DIR, 'public', 'uploads');
const IMG_DIR = path.join(ROOT_DIR, 'public', 'img');

function ensureDirs() {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function getTimestamp() {
  const now = new Date(Date.now() + 7 * 3600 * 1000); // WIB (UTC+7)
  return now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function isSafeFilename(filename) {
  return /^[a-zA-Z0-9._-]+\.zip$/.test(filename) && !filename.includes('..');
}

function isAdmin(user) {
  return String(user?.role || '').toLowerCase() === 'administrator';
}

function wantsJson(req) {
  return req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'));
}

function respondAction(req, res, { ok, message, status = 200, restarting = false }) {
  if (wantsJson(req)) {
    return res.status(status).json({ ok, message, restarting });
  }
  const param = ok ? 'success' : 'error';
  return res.redirect(`/backup?${param}=${encodeURIComponent(message)}`);
}

async function buildBackupArchive(prefix = 'simajar-backup', createdBy = 'System') {
  ensureDirs();
  const stamp = getTimestamp();
  const zipFilename = `${prefix}-${stamp}.zip`;
  const zipPath = path.join(BACKUP_DIR, zipFilename);
  const tempDbPath = path.join(BACKUP_DIR, `.tmp-${stamp}.db`);

  try {
    await db.backup(tempDbPath);

    const tables = db.prepare(`
      SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
    `).all().map(r => r.name);

    const manifest = {
      app: 'SIMAJAR',
      version: '1.0.0',
      created_at: new Date(Date.now() + 7 * 3600 * 1000).toISOString().replace('Z', '+07:00'),
      created_by: createdBy,
      tables_count: tables.length,
      tables
    };

    const zip = new AdmZip();
    zip.addLocalFile(tempDbPath, 'database', 'simajar.db');
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

    if (fs.existsSync(UPLOADS_DIR)) {
      zip.addLocalFolder(UPLOADS_DIR, 'public/uploads');
    }
    if (fs.existsSync(IMG_DIR)) {
      zip.addLocalFolder(IMG_DIR, 'public/img');
    }

    zip.writeZip(zipPath);
    return { zipFilename, zipPath };
  } finally {
    if (fs.existsSync(tempDbPath)) {
      try { fs.unlinkSync(tempDbPath); } catch (_) {}
    }
  }
}

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

exports.index = (req, res) => {
  if (!isAdmin(req.user)) {
    return res.status(403).render('forbidden', {
      title: '403 Akses Ditolak',
      message: 'Fitur Backup & Restore hanya dapat diakses oleh Administrator.'
    });
  }

  ensureDirs();
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(f => f.endsWith('.zip'))
    .map(filename => {
      const fullPath = path.join(BACKUP_DIR, filename);
      const stat = fs.statSync(fullPath);
      let manifest = null;
      try {
        const zip = new AdmZip(fullPath);
        const entry = zip.getEntry('manifest.json');
        if (entry) manifest = JSON.parse(entry.getData().toString('utf8'));
      } catch (_) {}

      return {
        filename,
        sizeBytes: stat.size,
        sizeFormatted: formatBytes(stat.size),
        createdAt: stat.mtime,
        manifest
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);

  const dbSize = fs.existsSync(DB_PATH) ? formatBytes(fs.statSync(DB_PATH).size) : '0 B';

  res.render('maintenances/backuprestores', {
    title: 'Backup & Restore Sistem',
    activeMenu: 'backup',
    backups: files,
    dbSize,
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

exports.create = async (req, res) => {
  if (!isAdmin(req.user)) {
    return respondAction(req, res, { ok: false, status: 403, message: 'Akses ditolak.' });
  }

  try {
    const { zipFilename } = await buildBackupArchive('simajar-backup', req.user.full_name);

    logAudit(req, {
      action: 'CREATE',
      entityType: 'backup',
      description: `Membuat arsip backup sistem: ${zipFilename}`
    });

    return respondAction(req, res, {
      ok: true,
      message: `Backup berhasil dibuat: ${zipFilename}`
    });
  } catch (err) {
    console.error('Backup error:', err);
    return respondAction(req, res, {
      ok: false,
      status: 500,
      message: `Gagal membuat backup: ${err.message}`
    });
  }
};

exports.download = (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).send('Forbidden');
  const { filename } = req.params;
  if (!isSafeFilename(filename)) return res.status(400).send('Nama file tidak valid');

  const filePath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(filePath)) {
    return res.redirect('/backup?error=File+backup+tidak+ditemukan');
  }

  res.download(filePath, filename);
};

exports.destroy = (req, res) => {
  if (!isAdmin(req.user)) {
    return respondAction(req, res, { ok: false, status: 403, message: 'Akses ditolak.' });
  }

  const { filename } = req.params;
  if (!isSafeFilename(filename)) {
    return respondAction(req, res, { ok: false, status: 400, message: 'Nama file tidak valid.' });
  }

  const filePath = path.join(BACKUP_DIR, filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    logAudit(req, {
      action: 'DELETE',
      entityType: 'backup',
      description: `Menghapus file backup: ${filename}`
    });
  }

  return respondAction(req, res, {
    ok: true,
    message: `File backup "${filename}" berhasil dihapus.`
  });
};

exports.restore = async (req, res) => {
  if (!isAdmin(req.user)) {
    return respondAction(req, res, { ok: false, status: 403, message: 'Akses ditolak.' });
  }

  ensureDirs();
  let sourceZipPath = null;
  let isUploadedTemp = false;

  if (req.file && req.file.path) {
    sourceZipPath = req.file.path;
    isUploadedTemp = true;
  } else if (req.body.existing_filename && isSafeFilename(req.body.existing_filename)) {
    sourceZipPath = path.join(BACKUP_DIR, req.body.existing_filename);
  }

  if (!sourceZipPath || !fs.existsSync(sourceZipPath)) {
    return respondAction(req, res, {
      ok: false,
      status: 400,
      message: 'Silakan pilih file backup .zip yang valid.'
    });
  }

  const extractDir = path.join(BACKUP_DIR, `.restore-extract-${Date.now()}`);

  try {
    const zip = new AdmZip(sourceZipPath);
    zip.extractAllTo(extractDir, true);

    const extractedDb = path.join(extractDir, 'database', 'simajar.db');
    if (!fs.existsSync(extractedDb)) {
      throw new Error('Arsip ZIP tidak valid: file database/simajar.db tidak ditemukan.');
    }

    // Validasi integritas SQLite & salin secara atomik ke database produksi aktif tanpa mematikan server
    const sourceDb = new Database(extractedDb, { readonly: true });
    try {
      const integrity = sourceDb.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') {
        throw new Error('Database di dalam arsip ZIP rusak (integrity_check gagal).');
      }

      // Buat safety backup otomatis sebelum database ditimpa
      await buildBackupArchive('pre-restore-safety', req.user.full_name);

      // Flush WAL aktif jika ada, lalu timpa isi database secara atomik via SQLite Online Backup API
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
      await sourceDb.backup(DB_PATH);
    } finally {
      sourceDb.close();
    }

    // Pulihkan folder media jika tersedia di arsip
    const extractedUploads = path.join(extractDir, 'public', 'uploads');
    const extractedImg = path.join(extractDir, 'public', 'img');
    if (fs.existsSync(extractedUploads)) copyDirRecursive(extractedUploads, UPLOADS_DIR);
    if (fs.existsSync(extractedImg)) copyDirRecursive(extractedImg, IMG_DIR);

    logAudit(req, {
      action: 'UPDATE',
      entityType: 'restore',
      description: `Melakukan restore sistem dari ${req.file ? req.file.originalname : req.body.existing_filename}`
    });

    // Bersihkan folder ekstraksi sementara & file upload temp
    fs.rmSync(extractDir, { recursive: true, force: true });
    if (isUploadedTemp && fs.existsSync(sourceZipPath)) fs.unlinkSync(sourceZipPath);

    return respondAction(req, res, {
      ok: true,
      restarting: false,
      message: 'Restore database & media berhasil dipulihkan!'
    });
  } catch (err) {
    console.error('Restore error:', err);
    if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
    if (isUploadedTemp && fs.existsSync(sourceZipPath)) fs.unlinkSync(sourceZipPath);
    return respondAction(req, res, {
      ok: false,
      status: 500,
      message: `Gagal melakukan restore: ${err.message}`
    });
  }
};