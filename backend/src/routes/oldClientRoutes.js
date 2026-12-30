const express = require('express');
const router = express.Router();
const {
  createOldClient,
  getAllOldClients,
  getOldClient,
  updateOldClient,
  deleteOldClient
} = require('../controllers/oldClientController');
const { protect, requirePermission } = require('../middleware/authMiddleware');

router.use(protect, requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] }));

router.route('/')
  .post(createOldClient)
  .get(getAllOldClients);

router.route('/:id')
  .get(getOldClient)
  .put(updateOldClient)
  .delete(deleteOldClient);

module.exports = router;
