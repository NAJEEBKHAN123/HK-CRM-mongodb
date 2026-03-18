// models/Company.js
const mongoose = require('mongoose');

const companySchema = new mongoose.Schema({
  clientId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Client', 
    required: [true, 'Le client est requis'] 
  },
  
  // Basic company info
  nomSociete: { 
    type: String, 
    required: [true, 'Le nom de la société est requis'],
    trim: true
  },
  companyNumber: { 
    type: String, 
    required: [true, 'Le numéro de société est requis'],
    trim: true,
    unique: true
  },
  dateIncorporation: { 
    type: Date, 
    required: [true, 'La date d\'incorporation est requise']
  },
  shareholder: { 
    type: String, 
    required: [true, 'L\'actionnaire est requis'],
    trim: true
  },
  director: { 
    type: String, 
    required: [true, 'Le directeur est requis'],
    trim: true
  },
  secretary: { 
    type: String, 
    required: [true, 'Le secrétaire est requis'],
    trim: true
  },
  registeredAddress: { 
    type: String, 
    required: [true, 'L\'adresse enregistrée est requise'],
    trim: true
  },
  
  // Important dates
  brExpiryDate: { 
    type: Date, 
    required: [true, 'La date d\'expiration BR est requise']
  },
  annualReturnDueDate: { 
    type: Date, 
    required: [true, 'La date d\'échéance du rapport annuel est requise']
  },
  
  // Status
  statut: { 
    type: String, 
    required: true,
    enum: ['Active', 'Pending', 'Closed'],
    default: 'Active'
  },
  
  // Documents (from Section 4.3)
  documents: [{
    type: {
      type: String,
      enum: [
        'nnc1', 
        'certificate_incorporation', 
        'br_certificate', 
        'annual_return', 
        'other'
      ],
      required: true
    },
    filename: String,
    path: String,
    uploadedAt: { type: Date, default: Date.now },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    description: String
  }],
  
  // KYC Data (from the detailed form in docs)
  kyc: {
    // Personal Info
    nom: String,
    prenom: String,
    nationalite: String,
    passportNo: String,
    emailPerso: String,
    telephonePerso: String,
    adressePersonelle: String,
    
    // Business Info
    businessName: String,
    emailPro: String,
    businessPhone: String,
    website: String,
    directors: [String], // Multiple directors allowed
    shareholders: [{
      name: String,
      shares: Number
    }],
    
    // Banking
    compteBancaire: {
      type: Boolean,
      default: false
    },
    besoinCompteBancaire: {
      type: Boolean,
      default: true // "nous vous le créons sans frais"
    },
    
    // Documents
    justificatifDomicile: String,
    certificatEnregistrement: String
  },
  
  // Reminders tracking (for Section 4.6)
  reminders: {
    br_notified: { type: Boolean, default: false },
    annual_notified: { type: Boolean, default: false },
    service_notified: { type: Boolean, default: false },
    lastReminderSent: Date
  },
  
  // Metadata
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
  timestamps: true
});

// Indexes for performance
companySchema.index({ clientId: 1 });
companySchema.index({ companyNumber: 1 });
companySchema.index({ brExpiryDate: 1 });
companySchema.index({ annualReturnDueDate: 1 });
companySchema.index({ statut: 1 });

// Virtual to check if BR is expiring soon
companySchema.virtual('isBRExpiringSoon').get(function() {
  if (!this.brExpiryDate) return false;
  const thirtyDaysFromNow = new Date();
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
  return this.brExpiryDate <= thirtyDaysFromNow;
});

// Virtual to check if Annual Return is due soon
companySchema.virtual('isAnnualReturnDueSoon').get(function() {
  if (!this.annualReturnDueDate) return false;
  const thirtyDaysFromNow = new Date();
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
  return this.annualReturnDueDate <= thirtyDaysFromNow;
});

companySchema.set('toJSON', { virtuals: true });
companySchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Company', companySchema);