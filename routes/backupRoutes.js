const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const backupController = require('../controllers/backupController');
const { requireAuth } = require('../middlewares/authMiddleware');

const tmpUploadDir = path.join(__dirname, '..', 'backups', '.tmp-uploads');
if (!fs.existsSync(tmpUploadDir)) fs.mkdirSync(tmpUploadDir, { recursive: true });

const uploadZip = multer({
  dest: tmpUploadDir,
  fileFilter: (req, file, cb) => {
    if (file.originalname.toLowerCase().endsWith('.zip')) return cb(null, true);
    cb(new Error('Hanya file arsip .zip yang diperbolehkan.'));
  }
});

router.get('/backup', requireAuth, backupController.index);
router.post('/backup/create', requireAuth, backupController.create);
router.get('/backup/download/:filename', requireAuth, backupController.download);
router.post('/backup/restore', requireAuth, uploadZip.single('backup_file'), backupController.restore);
router.post('/backup/delete/:filename', requireAuth, backupController.destroy);

module.exports = router;