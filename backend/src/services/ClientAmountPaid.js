const { recordClientPayment } = require('./paymentService');

/**
 * Service adapter for /api/clientPayment/:clientId.
 * Returns structured result without sending an HTTP response directly,
 * fixing the double-response bug in the previous implementation.
 */
exports.updateClientPaidAmount = async (req) => {
  try {
    const { clientId } = req.params;
    const { payingAmount, amount, date, mode, utr, utrNumber, month, periodFrom, periodTo, projectPeriod, historyIndex, idempotencyKey } =
      req.body || {};

    const headerKey = req.headers?.['x-idempotency-key'];
    const result = await recordClientPayment({
      clientId,
      payingAmount: payingAmount !== undefined ? payingAmount : amount,
      mode,
      date,
      utr: utr !== undefined ? utr : utrNumber,
      month,
      periodFrom,
      periodTo,
      projectPeriod,
      historyIndex,
      idempotencyKey: idempotencyKey || headerKey,
      actor: {
        userId: req.user?._id,
        role: req.role,
        staffRole: req.staffRole,
      },
    });

    return {
      success: true,
      statusCode: 200,
      message: 'Payment updated successfully',
      data: result.client,
    };
  } catch (error) {
    const statusCode = error?.statusCode || 500;
    return {
      success: false,
      statusCode,
      message: error?.message || 'Error updating payment',
    };
  }
};
