const transactionService = require('../services/transactionService');

exports.createTransaction = async (req, res) => {
  try {
    const idempotencyKey = req.body?.idempotencyKey || req.headers?.['x-idempotency-key'];
    const transaction = await transactionService.createTransaction(req.body, {
      idempotencyKey,
      actor: {
        userId: req.user?._id,
        role: req.role,
        staffRole: req.staffRole,
      },
    });

    res.status(201).json({
      success: true,
      data: transaction,
    });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getAllTransactions = async (req, res) => {
  try {
    const { type, startDate, endDate } = req.query;
    const result = await transactionService.getAllTransactions({ type, startDate, endDate });

    res.status(200).json({
      success: true,
      count: result.length,
      data: result,
    });
  } catch (error) {
    res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Server Error',
    });
  }
};

exports.getTransactionById = async (req, res) => {
  try {
    const transaction = await transactionService.getTransactionById(req.params.id);

    res.status(200).json({
      success: true,
      data: transaction,
    });
  } catch (error) {
    res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Server Error',
    });
  }
};

exports.updateTransaction = async (req, res) => {
  try {
    const updatedTransaction = await transactionService.updateTransaction(req.params.id, req.body);

    res.status(200).json({
      success: true,
      data: updatedTransaction,
    });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      message: error.message,
    });
  }
};

exports.deleteTransaction = async (req, res) => {
  try {
    const result = await transactionService.deleteTransaction(req.params.id);

    res.status(200).json({
      success: true,
      message: result.message || 'Transaction deleted successfully',
    });
  } catch (error) {
    res.status(error?.statusCode || 500).json({
      success: false,
      message: error.message || 'Server Error',
    });
  }
};
