const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const staffSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  role: {
    type: String,
    default: 'Other'
  },
  reportingPerson: {
    type: [String],
    default: []
  },
  phone: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  monthlySalary: {
    type: Number,
    required: true
  },
  department: {
    type: String,
    required: true
  },
  jobType: {
    type: String,
    required: true,
    enum: ['Permanent', 'Intern', 'Part-time']
  },
  salaryCalculationType: {
    type: String,
    enum: ['hourly', 'daily'],
    default: 'hourly'
  },
  exemptClockInOut: {
    type: Boolean,
    default: false
  },
  joiningDate: {
    type: Date,
    default: Date.now
  },
  salaryStatus: {
    type: String,
    enum: ['Paid', 'Pending'],
    default: 'Pending'
  },
  salaryHistory: [{
    month: String, // e.g., "June 2026"
    baseSalary: Number,
    earnedSalary: Number, // Gross salary earned based on hours and attendance
    advanceDeduction: { type: Number, default: 0 }, // Amount deducted towards advance pay
    payoutSalary: Number, // Net payout paid to employee after advance deduction
    advanceBalanceRemaining: { type: Number, default: 0 }, // Advance balance left after this payout
    totalLeaves: Number,
    totalHalfDays: Number,
    casualLeavesUsed: { type: Number, default: 0 },
    paidAt: { type: Date, default: Date.now },
    mode: { type: String, enum: ['cash', 'online'], required: true },
    method: { type: String, enum: ['phonepe', 'paytm', 'google_pay', 'bank_transfer', 'cash'], required: true },
    utrNumber: { type: String }
  }],
  advances: [{
    amount: { type: Number, required: true },
    date: { type: Date, default: Date.now },
    reason: { type: String, default: '' },
    mode: { type: String, enum: ['cash', 'online'], default: 'online' },
    method: { type: String, enum: ['phonepe', 'paytm', 'google_pay', 'bank_transfer', 'cash', 'other'], default: 'phonepe' },
    utrNumber: { type: String, default: '' },
    status: { type: String, enum: ['Pending', 'Settled', 'Deferred'], default: 'Pending' },
    settledInMonth: { type: String, default: null }, // e.g. "July 2026"
    settledAmount: { type: Number, default: 0 },
    settledAt: { type: Date, default: null },
    notes: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
  }],
  salaryRevisions: [{
    effectiveDate: { type: Date, required: true },
    monthlySalary: { type: Number, required: true },
    jobType: { type: String }
  }],
  clock: [{
    date: {
      type: Date,
      default: Date.now
    },
    sessions: [{
      clockIn: {
        type: String,
        required: true
      },
      clockOut: {
        type: String,
        default: null
      },
      duration: {
        type: String,
        default: '-'
      }
    }],
    totalHours: {
      type: String,
      default: '-'
    }
  }],
  work: [{
    tasks: [{
      name: {
        type: String,
        required: true
      },
      completed: {
        type: Boolean,
        default: false
      },
      isExtra: {
        type: Boolean,
        default: false
      }
    }],
    date: {
      type: Date,
      default: Date.now
    }
  }],

  clock_status: {
    type: String,
    enum: ['clock_in', 'clock_out'],
    default: 'clock_out'
  },
  todaySatisfaction: {
    type: String,
    enum: ['red', 'yellow', 'green', 'none'],
    default: 'none'
  },
  satisfactionHistory: [{
    date: String,
    level: { type: String, enum: ['red', 'yellow', 'green'] },
    markedBy: String
  }],
  todayComment: {
    type: String,
    default: ''
  },
  commentUpdatedBy: {
    type: String,
    default: ''
  },
  commentHistory: [{
    date: String,
    comment: String,
    markedBy: String
  }],
  status: {
    type: String,
    enum: ['Present', 'Absent', 'On Leave', 'Clocked Out', 'Half-Day'],
    default: 'Absent'
  },
  attendance: [{
    date: { type: Date, default: Date.now },
    status: { type: String, enum: ['Present', 'Absent', 'Half-Day', 'On Leave'] }
  }],
  accountHolder: {
    type: String
  },
  accountNumber: {
    type: String
  },
  ifscCode: {
    type: String
  },
  bankName: {
    type: String
  },
  documents: [{
    name: String,
    path: String
  }],
  employeeId: {
    type: String,
    unique: true
  },
  profilePic: {
    type: String,
    default: ''
  },
  password: {
    type: String
  },
  permissions: {
    type: [String],
    default: undefined
  },
  authToken: {
    type: String
  },
  isRemoved: {
    type: Boolean,
    default: false
  },
  isSalaryLocked: {
    type: Boolean,
    default: false
  },
  removedAt: {
    type: Date,
    default: null
  },
  totalCasualLeaves: { type: Number, default: 0 },
  leaves: [{
    date: { type: Date, default: Date.now },
    type: { type: String, enum: ['Casual', 'Sick', 'Other'], default: 'Casual' }
  }],
  biometricCredentials: [{
    credentialID: { type: String, required: true },
    publicKey: { type: String, required: true },
    counter: { type: Number, default: 0 },
    transports: [String],
    deviceName: { type: String, default: 'My Device' },
    createdAt: { type: Date, default: Date.now }
  }],
  currentBiometricChallenge: { type: String, default: null }
}, {
  timestamps: true
});

// Hash password before saving
staffSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

// Method to compare password
staffSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

staffSchema.index({ isRemoved: 1, role: 1, department: 1 });
staffSchema.index({ employeeId: 1, isRemoved: 1 });
staffSchema.index({ isRemoved: 1, role: 1 });
staffSchema.index({ isRemoved: 1, department: 1 });
staffSchema.index({ reportingPerson: 1 });
staffSchema.index({ createdAt: -1 });
staffSchema.index({ 'biometricCredentials.credentialID': 1 });

module.exports = mongoose.model('Staff', staffSchema);