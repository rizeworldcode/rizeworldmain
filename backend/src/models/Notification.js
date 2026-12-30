const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  type: {
    type: String,
    enum: ['Payment Reminder', 'Client Alert', 'Urgent', 'CRM Follow-up'],
    default: 'Payment Reminder'
  },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Urgent'],
    default: 'Medium'
  },
  recipientRoles: [{
    type: String
  }],
  recipientStaff: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Staff'
  }],
  readBy: [{
    staffId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff'
    },
    readAt: {
      type: Date,
      default: Date.now
    }
  }],
  dismissedBy: [{
    staffId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff'
    },
    dismissedAt: {
      type: Date,
      default: Date.now
    }
  }],
  clientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client'
  },
  oldClientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'OldClient'
  },
  leadId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'CompanyLead'
  },
  dueDate: {
    type: Date
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

notificationSchema.index({ isActive: 1, createdAt: -1 });
notificationSchema.index({ isActive: 1, recipientRoles: 1, createdAt: -1 });
notificationSchema.index({ recipientRoles: 1 });
notificationSchema.index({ recipientStaff: 1 });
notificationSchema.index({ clientId: 1 });
notificationSchema.index({ oldClientId: 1 });
notificationSchema.index({ leadId: 1 });
notificationSchema.index({ dueDate: 1 });
notificationSchema.index({ 'readBy.staffId': 1 });

module.exports = mongoose.model('Notification', notificationSchema);

