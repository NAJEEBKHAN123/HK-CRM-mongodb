// models/Client.js
const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema({
  // Identity Information
  type: { 
    type: String, 
    required: [true, 'Le type de client est requis'],
    enum: {
      values: ['particulier', 'societe', 'ecommerce'],
      message: 'Type de client invalide'
    }
  },
  nomSociete: { 
    type: String,
    trim: true,
    default: ''
  },
  nomContact: { 
    type: String, 
    required: [true, 'Le nom de contact est requis'],
    trim: true
  },
  prenomContact: { 
    type: String, 
    required: [true, 'Le prénom de contact est requis'],
    trim: true
  },
  email: { 
    type: String, 
    required: [true, 'L\'email est requis'],
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Email invalide']
  },
  telephone: { 
    type: String, 
    required: [true, 'Le téléphone est requis'],
    trim: true
  },
  pays: { 
    type: String, 
    required: [true, 'Le pays est requis'],
    trim: true
  },
  source: { 
    type: String, 
    required: [true, 'La source est requise'],
    enum: {
      values: ['SEO', 'Ads', 'Referral', 'Direct', 'Other'],
      message: 'Source invalide'
    }
  },
  responsableInterne: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User',
    default: null
  },
  notesInternes: { 
    type: String,
    default: ''
  },
  
  // HK Specific
  dejaSocieteHK: { 
    type: Boolean, 
    default: false 
  },
  passeport: {
    filename: String,
    path: String,
    uploadedAt: Date,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  
  // Pipeline Status (from Section 4.2)
  statut: { 
    type: String, 
    default: 'Nouveau lead',
    enum: [
      'Nouveau lead',
      'Contacter',
      'Intéressé',
      'En attente documents',
      'Paiement reçu',
      'Société créée',
      'Dossier clos',
      'Renouvellement à venir'
    ]
  },
  
  // Status change history (for audit trail)
  statutHistory: [{
    from: String,
    to: String,
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changedAt: { type: Date, default: Date.now },
    notes: String
  }],
  
  // Metadata
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
  timestamps: true
});

// Index for faster searches
clientSchema.index({ email: 1 });
clientSchema.index({ nomContact: 1, prenomContact: 1 });
clientSchema.index({ statut: 1 });
clientSchema.index({ responsableInterne: 1 });
clientSchema.index({ createdAt: -1 });

// Method to update status with history
clientSchema.methods.updateStatus = function(newStatus, userId, notes = '') {
  this.statutHistory.push({
    from: this.statut,
    to: newStatus,
    changedBy: userId,
    notes: notes,
    changedAt: new Date()
  });
  this.statut = newStatus;
  this.updatedBy = userId;
  return this.save();
};

// Virtual for full contact name
clientSchema.virtual('fullContactName').get(function() {
  return `${this.prenomContact} ${this.nomContact}`;
});

clientSchema.set('toJSON', { virtuals: true });
clientSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Client', clientSchema);