const {
  getFaceplateCatalog,
  renderFaceplatePreview,
  saveCustomFaceplate,
  deleteCustomFaceplate
} = require('../utils/faceplateCatalog');

exports.injectFaceplateCatalog = (req, res, next) => {
  res.locals.faceplateCatalog = getFaceplateCatalog();
  next();
};

exports.requireDeviceWrite = (req, res, next) => {
  if (typeof res.locals.can === 'function' && res.locals.can('device.write')) {
    return next();
  }
  return res.status(403).send('Akses ditolak: Anda tidak memiliki hak akses device.write.');
};

exports.index = (req, res) => {
  res.render('faceplates/faceplates', {
    title: 'Daftar Faceplate',
    activeMenu: 'faceplates',
    faceplates: res.locals.faceplateCatalog || getFaceplateCatalog(),
    successMsg: req.query.success || null,
    errorMsg: req.query.error || null
  });
};

exports.preview = (req, res) => {
  try {
    const html = renderFaceplatePreview(req.body.rawCode || '', req.body);
    return res.json({ ok: true, html });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
};

exports.store = (req, res) => {
  try {
    const key = saveCustomFaceplate(req.body, false);
    return res.redirect(`/faceplates?success=${encodeURIComponent(`Faceplate "${key}.ejs" berhasil ditambahkan dan disinkronkan!`)}`);
  } catch (err) {
    return res.redirect(`/faceplates?error=${encodeURIComponent(err.message)}`);
  }
};

exports.update = (req, res) => {
  try {
    const key = saveCustomFaceplate({ ...req.body, key: req.params.key }, true);
    return res.redirect(`/faceplates?success=${encodeURIComponent(`Faceplate "${key}.ejs" berhasil diperbarui.`)}`);
  } catch (err) {
    return res.redirect(`/faceplates?error=${encodeURIComponent(err.message)}`);
  }
};

exports.destroy = (req, res) => {
  try {
    deleteCustomFaceplate(req.params.key);
    return res.redirect(`/faceplates?success=${encodeURIComponent(`Faceplate "${req.params.key}.ejs" berhasil dihapus.`)}`);
  } catch (err) {
    return res.redirect(`/faceplates?error=${encodeURIComponent(err.message)}`);
  }
};