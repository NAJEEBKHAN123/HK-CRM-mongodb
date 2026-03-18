// models/Reminder.js
const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema({
  type: {
    type: String,
    required: true,
    enum: [
      'annual_return',
      'br_renewal',
      'service_renewal',
      'payment_due',
      'document_expiry',
      'task',
      'follow_up'
    ]
  },
  
  // Related entities
  clientId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Client', 
    required: true 
  },
  companyId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Company' 
  },
  invoiceId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Invoice' 
  },
  documentId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Document' 
  },
  
  // Reminder details
  title: {
    type: String,
    required: true
  },
  description: String,
  dueDate: {
    type: Date,
    required: true
  },
  reminderDate: {
    type: Date,
    required: true
  },
  
  // Configuration (Section 4.6 - configurable days)
  daysBeforeExpiry: {
    type: Number,
    default: 30
  },
  
  // Status
  status: {
    type: String,
    enum: ['pending', 'sent', 'acknowledged', 'completed', 'cancelled'],
    default: 'pending'
  },
  
  // Notifications
  emailSent: {
    type: Boolean,
    default: false
  },
  dashboardNotified: {
    type: Boolean,
    default: false
  },
  emailSentAt: Date,
  dashboardNotifiedAt: Date,
  emailError: String,
  
  // For recurring reminders
  isRecurring: {
    type: Boolean,
    default: false
  },
  recurringInterval: {
    type: String,
    enum: ['daily', 'weekly', 'monthly', 'yearly']
  },
  recurringEndDate: Date,
  
  // Who acknowledged it
  acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  acknowledgedAt: Date,
  acknowledgedNotes: String,
  
  // Priority
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'urgent'],
    default: 'medium'
  },
  
  // Metadata
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  lastCheckedAt: Date,
  errorCount: { type: Number, default: 0 }
}, {
  timestamps: true
});

// Indexes for efficient queries
reminderSchema.index({ dueDate: 1, status: 1 });
reminderSchema.index({ reminderDate: 1, status: 1 });
reminderSchema.index({ clientId: 1, status: 1 });
reminderSchema.index({ type: 1, status: 1 });
reminderSchema.index({ 'emailSent': 1, 'status': 1 });

// Virtual to check if reminder is overdue
reminderSchema.virtual('isOverdue').get(function() {
  return this.status === 'pending' && this.dueDate < new Date();
});

// Virtual for days until due
reminderSchema.virtual('daysUntilDue').get(function() {
  const now = new Date();
  const diffTime = this.dueDate - now;
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
});

// Virtual for status color (UI)
reminderSchema.virtual('statusColor').get(function() {
  if (this.status === 'completed') return 'green';
  if (this.status === 'cancelled') return 'gray';
  if (this.isOverdue) return 'red';
  if (this.status === 'sent') return 'orange';
  if (this.daysUntilDue <= 7) return 'orange';
  if (this.daysUntilDue <= 14) return 'yellow';
  return 'blue';
});

// Virtual for status label (UI)
reminderSchema.virtual('statusLabel').get(function() {
  if (this.status === 'completed') return 'Terminé';
  if (this.status === 'cancelled') return 'Annulé';
  if (this.status === 'sent') return 'Notification envoyée';
  if (this.isOverdue) return 'En retard';
  if (this.daysUntilDue <= 7) return 'Urgent';
  if (this.daysUntilDue <= 14) return 'Bientôt';
  return 'À venir';
});

reminderSchema.set('toJSON', { virtuals: true });
reminderSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Reminder', reminderSchema);