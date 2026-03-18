// models/Document.js
const mongoose = require('mongoose');

const documentSchema = new mongoose.Schema({
  clientId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Client', 
    required: true 
  },
  companyId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Company' 
  },
  
  // Document info
  documentType: {
    type: String,
    required: true,
    enum: [
      'passeport',
      'nnc1',
      'certificate_incorporation',
      'br_certificate',
      'annual_return',
      'justificatif_domicile',
      'certificat_enregistrement',
      'other'
    ]
  },
  originalFilename: {
    type: String,
    required: true
  },
  storedFilename: {
    type: String,
    required: true
  },
  filePath: {
    type: String,
    required: true
  },
  fileSize: {
    type: Number,
    required: true
  },
  mimeType: {
    type: String,
    required: true
  },
  
  // Security (Section 4.5 requirements)
  isPublic: {
    type: Boolean,
    default: false // MUST be false as per docs
  },
  accessLog: [{
    accessedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    accessedAt: { type: Date, default: Date.now },
    ipAddress: String
  }],
  
  // Metadata
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  description: String,
  
  // For document expiry (if applicable)
  expiryDate: Date
}, {
  timestamps: true
});

// Indexes
documentSchema.index({ clientId: 1 });
documentSchema.index({ companyId: 1 });
documentSchema.index({ documentType: 1 });
documentSchema.index({ createdAt: -1 });

// Method to log access (Section 4.5 requirement)
documentSchema.methods.logAccess = function(userId, ipAddress) {
  this.accessLog.push({
    accessedBy: userId,
    ipAddress: ipAddress
  });
  return this.save();
};

module.exports = mongoose.model('Document', documentSchema);