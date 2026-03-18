// models/Invoice.js
const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema({
  clientId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Client', 
    required: true 
  },
  companyId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Company' 
  },
  
  // Invoice details
  invoiceNumber: {
    type: String,
    required: true,
    unique: true
  },
  montantFacture: { 
    type: Number, 
    required: [true, 'Le montant facturé est requis'],
    min: [0, 'Le montant ne peut pas être négatif']
  },
  devise: { 
    type: String, 
    required: [true, 'La devise est requise'],
    enum: ['EUR', 'USD', 'HKD', 'GBP', 'CNY'],
    default: 'EUR'
  },
  
  // Payment status
  statutPaiement: { 
    type: String, 
    required: true,
    enum: ['Payé', 'En attente', 'Partiel'],
    default: 'En attente'
  },
  
  // Dates
  dateFacture: { 
    type: Date, 
    required: true,
    default: Date.now
  },
  datePaiement: { 
    type: Date 
  },
  
  // Subscription
  abonnementAnnuel: { 
    type: Boolean, 
    default: false 
  },
  prochaineEcheance: { 
    type: Date 
  },
  
  // Payment details
  payments: [{
    amount: Number,
    date: { type: Date, default: Date.now },
    method: {
      type: String,
      enum: ['Bank Transfer', 'Credit Card', 'Cash', 'Other']
    },
    reference: String,
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }],
  
  // Notes
  notes: String,
  
  // Metadata
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
  timestamps: true
});

// Generate invoice number before saving
invoiceSchema.pre('save', async function(next) {
  if (!this.invoiceNumber) {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const count = await this.constructor.countDocuments();
    this.invoiceNumber = `INV-${year}${month}-${String(count + 1).padStart(4, '0')}`;
  }
  next();
});

// Virtual for remaining amount
invoiceSchema.virtual('montantRestant').get(function() {
  const totalPaid = this.payments.reduce((sum, p) => sum + p.amount, 0);
  return this.montantFacture - totalPaid;
});

// Virtual for payment status color (for UI)
invoiceSchema.virtual('statusColor').get(function() {
  switch(this.statutPaiement) {
    case 'Payé': return 'green';
    case 'Partiel': return 'orange';
    case 'En attente': return 'red';
    default: return 'gray';
  }
});

invoiceSchema.set('toJSON', { virtuals: true });
invoiceSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Invoice', invoiceSchema);