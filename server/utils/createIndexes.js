// utils/createIndexes.js
const Client = require('../models/Client');
const Company = require('../models/Company');
const User = require('../models/User');
const Invoice = require('../models/Invoice');
const Reminder = require('../models/Reminder');
const ActivityLog = require('../models/ActivityLog');

module.exports = async () => {
  try {
    console.log('🔨 Creating database indexes...');
    
    // User indexes
    await User.collection.createIndex({ email: 1 }, { unique: true });
    console.log('✅ User indexes created');
    
    // Client indexes
    await Client.collection.createIndex({ email: 1 });
    await Client.collection.createIndex({ statut: 1 });
    await Client.collection.createIndex({ responsableInterne: 1 });
    await Client.collection.createIndex({ createdAt: -1 });
    console.log('✅ Client indexes created');
    
    // Company indexes
    await Company.collection.createIndex({ clientId: 1 });
    await Company.collection.createIndex({ companyNumber: 1 }, { unique: true });
    await Company.collection.createIndex({ brExpiryDate: 1 });
    await Company.collection.createIndex({ annualReturnDueDate: 1 });
    console.log('✅ Company indexes created');
    
    // Invoice indexes
    await Invoice.collection.createIndex({ clientId: 1 });
    await Invoice.collection.createIndex({ invoiceNumber: 1 }, { unique: true });
    await Invoice.collection.createIndex({ statutPaiement: 1 });
    await Invoice.collection.createIndex({ prochaineEcheance: 1 });
    console.log('✅ Invoice indexes created');
    
    // Reminder indexes
    await Reminder.collection.createIndex({ dueDate: 1, status: 1 });
    await Reminder.collection.createIndex({ clientId: 1 });
    await Reminder.collection.createIndex({ type: 1 });
    console.log('✅ Reminder indexes created');
    
    // ActivityLog indexes
    await ActivityLog.collection.createIndex({ createdAt: -1 });
    await ActivityLog.collection.createIndex({ userId: 1, createdAt: -1 });
    console.log('✅ ActivityLog indexes created');
    
    console.log('🎉 All database indexes created successfully!');
  } catch (error) {
    console.error('❌ Error creating indexes:', error);
  }
};