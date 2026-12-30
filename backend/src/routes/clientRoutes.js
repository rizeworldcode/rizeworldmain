const express = require('express');
const router = express.Router();
const clientController = require('../controllers/clientController');
const { protect, requirePermission } = require('../middleware/authMiddleware');

router.use(protect);

// Staff portal Dashboard reads client list & updates client deliverables tasks
router.get('/', requirePermission(['clients', 'dashboard', 'costs'], { allowAnyStaff: true }), clientController.getAllClients);
router.get('/:id', requirePermission(['clients', 'dashboard'], { allowAnyStaff: true }), clientController.getClientById);
router.put('/:id/tasks', requirePermission('clients', { allowAnyStaff: true }), clientController.updateClientTasks);

// Client creation, full edits, renewals & cycle deletion: Admins with 'clients' permission or authorized staff roles
const requireClientsAdminOrAnalyst = requirePermission('clients', { allowStaffRoles: ['admin', 'data analyst'] });
router.post('/', requireClientsAdminOrAnalyst, clientController.createClient);
router.put('/:id', requireClientsAdminOrAnalyst, clientController.updateClient);
router.put('/:id/renew', requireClientsAdminOrAnalyst, clientController.renewClientPackage);
router.delete('/:id/cycles/:cycleIndex', requireClientsAdminOrAnalyst, clientController.deleteClientCycle);

module.exports = router;
