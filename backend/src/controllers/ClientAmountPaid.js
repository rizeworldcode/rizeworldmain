const { updateClientPaidAmount } = require('../services/ClientAmountPaid');

exports.updateClientPaidAmount = async (req, res) => {
  try {
    const result = await updateClientPaidAmount(req);
    const status = result?.statusCode || (result?.success ? 200 : 400);
    return res.status(status).json({
      success: Boolean(result?.success),
      message: result?.message,
      ...(result?.data !== undefined ? { data: result.data } : {}),
    });
  } catch (error) {
    console.error('Error in ClientAmountPaid controller:', error);
    return res.status(error?.statusCode || 500).json({
      success: false,
      message: error?.message || 'Error updating payment',
    });
  }
};
