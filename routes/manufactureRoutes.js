const express = require('express');
const router = express.Router();
const manufactureController = require('../controllers/manufactureController');
const { requireMenu, requirePermission } = require('../middlewares/authMiddleware');

// Redirect kompatibel jika mengakses URL lama
router.get('/manufactures', requireMenu('assets'), (req, res) => {
  return res.redirect('/brands');
});

// 1. Master Device Types / Jenis Perangkat
router.get('/device-types', requireMenu('assets'), manufactureController.indexDeviceTypes);
router.post('/device-types', requirePermission('asset.write'), manufactureController.storeDeviceType);
router.post('/device-types/:id/update', requirePermission('asset.write'), manufactureController.updateDeviceType);
router.post('/device-types/:id/delete', requirePermission('asset.write'), manufactureController.destroyDeviceType);

// 2. Master Brand / Merk
router.get('/brands', requireMenu('assets'), manufactureController.indexBrands);
router.post('/brands', requirePermission('asset.write'), manufactureController.storeBrand);
router.post('/brands/:id/update', requirePermission('asset.write'), manufactureController.updateBrand);
router.post('/brands/:id/delete', requirePermission('asset.write'), manufactureController.destroyBrand);

// 3. Master Model / Type
router.get('/device-models', requireMenu('assets'), manufactureController.indexModels);
router.post('/device-models', requirePermission('asset.write'), manufactureController.storeModel);
router.post('/device-models/:id/update', requirePermission('asset.write'), manufactureController.updateModel);
router.post('/device-models/:id/delete', requirePermission('asset.write'), manufactureController.destroyModel);
router.get('/device-models/export-excel', requirePermission('asset.write'), manufactureController.exportModelsExcel);

module.exports = router;