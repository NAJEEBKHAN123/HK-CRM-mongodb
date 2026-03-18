// models/ActivityLog.js
const mongoose = require('mongoose');

const activityLogSchema = new mongoose.Schema({
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  },
  userEmail: String,
  userRole: String,
  
  action: {
    type: String,
    required: true,
    enum: [
      'CREATE',
      'UPDATE',
      'DELETE',
      'VIEW',
      'LOGIN',
      'LOGOUT',
      '2FA_VERIFY',
      'DOWNLOAD',
      'UPLOAD',
      'STATUS_CHANGE',
      'EXPORT'
    ]
  },
  
  entityType: {
    type: String,
    enum: [
      'client',
      'company',
      'invoice',
      'document',
      'user',
      'reminder',
      'setting'
    ]
  },
  entityId: mongoose.Schema.Types.ObjectId,
  
  // Details of what changed
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
    fields: [String]
  },
  
  // Request info (for security audit)
  ipAddress: String,
  userAgent: String,
  requestMethod: String,
  requestUrl: String,
  
  // Status
  status: {
    type: String,
    enum: ['success', 'failure', 'pending'],
    default: 'success'
  },
  errorMessage: String,
  
  // Duration of operation
  duration: Number, // in milliseconds
  
  // Additional metadata
  metadata: mongoose.Schema.Types.Mixed
}, {
  timestamps: true
});

// Indexes for fast queries
activityLogSchema.index({ userId: 1, createdAt: -1 });
activityLogSchema.index({ entityType: 1, entityId: 1 });
activityLogSchema.index({ action: 1 });
activityLogSchema.index({ createdAt: -1 });
activityLogSchema.index({ ipAddress: 1 });

// For security analysis
activityLogSchema.index({ status: 1, createdAt: -1 });

// TTL index - automatically delete logs older than 90 days
activityLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7776000 }); // 90 days

module.exports = mongoose.model('ActivityLog', activityLogSchema);