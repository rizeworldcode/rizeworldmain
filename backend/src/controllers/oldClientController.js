const OldClient = require('../models/OldClient');
const { checkAndTransferCompletedClients } = require('./clientController');
const cache = require('../utils/cache');
const clientAccountService = require('../services/clientAccountService');

// Create Old Client
exports.createOldClient = async (req, res) => {
  try {
    const payload = { ...req.body };
    const balances = clientAccountService.computeInitialBalances(
      payload.totalAmount !== undefined ? payload.totalAmount : payload.totalPrice,
      payload.paidAmount || 0
    );
    if (payload.totalAmount === undefined && payload.totalPrice !== undefined) {
      payload.totalAmount = balances.totalAmount;
    } else if (payload.totalAmount !== undefined) {
      payload.totalAmount = balances.totalAmount;
    }
    payload.paidAmount = balances.paidAmount;
    if (payload.pendingAmount === undefined) {
      payload.pendingAmount = balances.pendingAmount;
    }

    const oldClient = new OldClient(payload);
    await oldClient.save();
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');
    cache.flushByPrefix('clients:');
    res.status(201).json({
      success: true,
      message: 'Old client created successfully',
      data: oldClient
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get All Old Clients
exports.getAllOldClients = async (req, res) => {
  try {
    const oldClients = await OldClient.find().sort({ createdAt: -1 }).lean();
    res.status(200).json({
      success: true,
      count: oldClients.length,
      data: oldClients
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Get Single Old Client
exports.getOldClient = async (req, res) => {
  try {
    const oldClient = await OldClient.findById(req.params.id).lean();
    if (!oldClient) {
      return res.status(404).json({
        success: false,
        message: 'Old client not found'
      });
    }
    res.status(200).json({
      success: true,
      data: oldClient
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Update Old Client
exports.updateOldClient = async (req, res) => {
  try {
    const updatePayload = { ...req.body };
    if (
      (updatePayload.totalAmount !== undefined || updatePayload.paidAmount !== undefined) &&
      updatePayload.pendingAmount === undefined
    ) {
      const existing = await OldClient.findById(req.params.id).lean();
      if (existing) {
        const nextTotal = updatePayload.totalAmount !== undefined ? updatePayload.totalAmount : existing.totalAmount;
        const nextPaid = updatePayload.paidAmount !== undefined ? updatePayload.paidAmount : existing.paidAmount;
        const balances = clientAccountService.computeInitialBalances(nextTotal, nextPaid);
        updatePayload.pendingAmount = balances.pendingAmount;
      }
    }

    const oldClient = await OldClient.findByIdAndUpdate(
      req.params.id,
      updatePayload,
      { new: true, runValidators: true }
    );
    if (!oldClient) {
      return res.status(404).json({
        success: false,
        message: 'Old client not found'
      });
    }
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');
    cache.flushByPrefix('clients:');
    res.status(200).json({
      success: true,
      message: 'Old client updated successfully',
      data: oldClient
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// Delete Old Client
exports.deleteOldClient = async (req, res) => {
  try {
    const oldClient = await OldClient.findByIdAndDelete(req.params.id);
    if (!oldClient) {
      return res.status(404).json({
        success: false,
        message: 'Old client not found'
      });
    }
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('dashboard:');
    cache.flushByPrefix('clients:');
    res.status(200).json({
      success: true,
      message: 'Old client deleted successfully'
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error.message
    });
  }
};
