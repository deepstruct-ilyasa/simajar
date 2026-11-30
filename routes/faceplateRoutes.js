const express = require('express');
const router = express.Router();
const faceplateController = require('../controllers/faceplateController');

router.get('/faceplates', faceplateController.index);
router.post('/api/faceplates/preview', faceplateController.requireDeviceWrite, faceplateController.preview);
router.post('/faceplates', faceplateController.requireDeviceWrite, faceplateController.store);
router.post('/faceplates/:key/update', faceplateController.requireDeviceWrite, faceplateController.update);
router.post('/faceplates/:key/delete', faceplateController.requireDeviceWrite, faceplateController.destroy);

module.exports = router;