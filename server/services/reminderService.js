// services/reminderService.js
const cron = require('node-cron');
const Reminder = require('../models/Reminder');
const Client = require('../models/Client');
const Company = require('../models/Company');
const User = require('../models/User');
const { sendReminderEmail } = require('../utils/email');
const { logActivity } = require('../utils/logger');

// Default settings (configurable via admin)
let settings = {
  annualReturnDays: 30,
  brRenewalDays: 30,
  serviceRenewalDays: 30,
  paymentDueDays: 7,
  documentExpiryDays: 30,
  checkInterval: '0 8 * * *', // 8 AM daily
  emailNotifications: true,
  dashboardNotifications: true
};

// Update settings function (called from controller)
const updateSettings = (newSettings) => {
  settings = { ...settings, ...newSettings };
  console.log('✅ Reminder settings updated:', settings);
};

// Main reminder check function
const checkReminders = async () => {
  console.log('🔍 Checking reminders...', new Date().toISOString());
  
  try {
    const now = new Date();
    
    // Find reminders that need to be sent
    const remindersToSend = await Reminder.find({
      status: 'pending',
      reminderDate: { $lte: now },
      $or: [
        { emailSent: false },
        { dashboardNotified: false }
      ]
    })
    .populate('clientId', 'nomContact prenomContact email telephone')
    .populate('companyId', 'nomSociete companyNumber')
    .populate('createdBy', 'nom prenom email');

    console.log(`📊 Found ${remindersToSend.length} reminders to process`);

    for (const reminder of remindersToSend) {
      await processReminder(reminder);
    }

    // Check for upcoming reminders to create (for companies, invoices, etc.)
    await createUpcomingReminders();

    // Clean up old completed reminders
    await cleanupOldReminders();

  } catch (error) {
    console.error('❌ Error in reminder service:', error);
    
    // Log error for monitoring
    await logActivity({
      userId: null,
      action: 'SYSTEM',
      entityType: 'reminder',
      status: 'failure',
      errorMessage: error.message,
      metadata: { service: 'reminderService' }
    });
  }
};

// Process individual reminder
// Process individual reminder
const processReminder = async (reminder) => {
  try {
    console.log(`Processing reminder: ${reminder._id} - ${reminder.title}`);

    // Send email if not sent and email notifications are enabled
    if (settings.emailNotifications && !reminder.emailSent) {
      // Prepare the data for the email function
      const reminderData = {
        type: reminder.type,
        companyName: reminder.companyId?.nomSociete || 'N/A',
        dueDate: reminder.dueDate,
        daysLeft: reminder.daysUntilDue,
        message: reminder.description || reminder.title
      };
      
      // Send email to the client's email address
      await sendReminderEmail(reminder.clientId.email, reminderData);
      reminder.emailSent = true;
      reminder.emailSentAt = new Date();
    }

    // Mark as dashboard notified
    if (!reminder.dashboardNotified) {
      reminder.dashboardNotified = true;
      reminder.dashboardNotifiedAt = new Date();
    }

    // Update status to 'sent' if both notifications are done
    if (reminder.emailSent && reminder.dashboardNotified) {
      reminder.status = 'sent';
    }

    reminder.lastCheckedAt = new Date();
    await reminder.save();

    // Log successful processing
    await logActivity({
      userId: reminder.createdBy || null,
      action: 'SYSTEM',
      entityType: 'reminder',
      entityId: reminder._id,
      status: 'success',
      metadata: {
        type: reminder.type,
        emailSent: reminder.emailSent,
        dashboardNotified: reminder.dashboardNotified
      }
    });

  } catch (error) {
    console.error(`Error processing reminder ${reminder._id}:`, error);
    
    reminder.errorCount = (reminder.errorCount || 0) + 1;
    reminder.lastCheckedAt = new Date();
    await reminder.save();

    // Log error
    await logActivity({
      userId: reminder.createdBy || null,
      action: 'SYSTEM',
      entityType: 'reminder',
      entityId: reminder._id,
      status: 'failure',
      errorMessage: error.message
    });
  }
};


// Create upcoming reminders automatically
const createUpcomingReminders = async () => {
  try {
    console.log('Creating upcoming reminders...');

    // Check for upcoming BR renewals
    await createBRReminders();

    // Check for upcoming Annual Returns
    await createAnnualReturnReminders();

    // Check for upcoming service renewals
    await createServiceRenewalReminders();

    // Check for upcoming payment due dates
    await createPaymentReminders();

    // Check for expiring documents
    await createDocumentExpiryReminders();

  } catch (error) {
    console.error('Error creating upcoming reminders:', error);
  }
};

// Create BR renewal reminders
const createBRReminders = async () => {
  try {
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + settings.brRenewalDays);

    const companies = await Company.find({
      brExpiryDate: {
        $lte: thirtyDaysFromNow,
        $gte: new Date()
      },
      'reminders.br_notified': { $ne: true },
      statut: 'Active'
    }).populate('clientId');

    for (const company of companies) {
      // Check if reminder already exists
      const existingReminder = await Reminder.findOne({
        type: 'br_renewal',
        companyId: company._id,
        status: { $in: ['pending', 'sent'] }
      });

      if (!existingReminder) {
        const reminderDate = new Date(company.brExpiryDate);
        reminderDate.setDate(reminderDate.getDate() - settings.brRenewalDays);

        await Reminder.create({
          type: 'br_renewal',
          clientId: company.clientId._id,
          companyId: company._id,
          title: `Renouvellement BR - ${company.nomSociete}`,
          description: `La Business Registration de ${company.nomSociete} expire le ${company.brExpiryDate.toLocaleDateString('fr-FR')}`,
          dueDate: company.brExpiryDate,
          reminderDate: reminderDate,
          daysBeforeExpiry: settings.brRenewalDays,
          priority: 'high',
          createdBy: company.createdBy
        });

        // Mark as notified in company
        company.reminders = company.reminders || {};
        company.reminders.br_notified = true;
        await company.save();

        console.log(`✅ Created BR reminder for ${company.nomSociete}`);
      }
    }

  } catch (error) {
    console.error('Error creating BR reminders:', error);
  }
};

// Create Annual Return reminders
const createAnnualReturnReminders = async () => {
  try {
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + settings.annualReturnDays);

    const companies = await Company.find({
      annualReturnDueDate: {
        $lte: thirtyDaysFromNow,
        $gte: new Date()
      },
      'reminders.annual_notified': { $ne: true },
      statut: 'Active'
    }).populate('clientId');

    for (const company of companies) {
      const existingReminder = await Reminder.findOne({
        type: 'annual_return',
        companyId: company._id,
        status: { $in: ['pending', 'sent'] }
      });

      if (!existingReminder) {
        const reminderDate = new Date(company.annualReturnDueDate);
        reminderDate.setDate(reminderDate.getDate() - settings.annualReturnDays);

        await Reminder.create({
          type: 'annual_return',
          clientId: company.clientId._id,
          companyId: company._id,
          title: `Rapport Annuel - ${company.nomSociete}`,
          description: `Le rapport annuel de ${company.nomSociete} est dû le ${company.annualReturnDueDate.toLocaleDateString('fr-FR')}`,
          dueDate: company.annualReturnDueDate,
          reminderDate: reminderDate,
          daysBeforeExpiry: settings.annualReturnDays,
          priority: 'high',
          createdBy: company.createdBy
        });

        company.reminders.annual_notified = true;
        await company.save();

        console.log(`✅ Created Annual Return reminder for ${company.nomSociete}`);
      }
    }

  } catch (error) {
    console.error('Error creating Annual Return reminders:', error);
  }
};

// Create Service Renewal reminders
const createServiceRenewalReminders = async () => {
  try {
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + settings.serviceRenewalDays);

    // Find invoices that are subscriptions and have upcoming renewal
    const Invoice = require('../models/Invoice');
    const invoices = await Invoice.find({
      abonnementAnnuel: true,
      prochaineEcheance: {
        $lte: thirtyDaysFromNow,
        $gte: new Date()
      },
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    }).populate('clientId').populate('companyId');

    for (const invoice of invoices) {
      const existingReminder = await Reminder.findOne({
        type: 'service_renewal',
        invoiceId: invoice._id,
        status: { $in: ['pending', 'sent'] }
      });

      if (!existingReminder) {
        const reminderDate = new Date(invoice.prochaineEcheance);
        reminderDate.setDate(reminderDate.getDate() - settings.serviceRenewalDays);

        await Reminder.create({
          type: 'service_renewal',
          clientId: invoice.clientId._id,
          companyId: invoice.companyId?._id,
          invoiceId: invoice._id,
          title: `Renouvellement service - Facture ${invoice.invoiceNumber}`,
          description: `Renouvellement annuel de ${invoice.montantFacture} ${invoice.devise}`,
          dueDate: invoice.prochaineEcheance,
          reminderDate: reminderDate,
          daysBeforeExpiry: settings.serviceRenewalDays,
          priority: 'medium',
          createdBy: invoice.createdBy
        });

        console.log(`✅ Created Service Renewal reminder for invoice ${invoice.invoiceNumber}`);
      }
    }

  } catch (error) {
    console.error('Error creating Service Renewal reminders:', error);
  }
};

// Create Payment reminders
const createPaymentReminders = async () => {
  try {
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + settings.paymentDueDays);

    const Invoice = require('../models/Invoice');
    const invoices = await Invoice.find({
      prochaineEcheance: {
        $lte: sevenDaysFromNow,
        $gte: new Date()
      },
      statutPaiement: { $in: ['En attente', 'Partiel'] }
    }).populate('clientId');

    for (const invoice of invoices) {
      const existingReminder = await Reminder.findOne({
        type: 'payment_due',
        invoiceId: invoice._id,
        status: { $in: ['pending', 'sent'] }
      });

      if (!existingReminder) {
        const reminderDate = new Date(invoice.prochaineEcheance);
        reminderDate.setDate(reminderDate.getDate() - settings.paymentDueDays);

        await Reminder.create({
          type: 'payment_due',
          clientId: invoice.clientId._id,
          invoiceId: invoice._id,
          title: `Paiement dû - ${invoice.invoiceNumber}`,
          description: `Facture de ${invoice.montantFacture} ${invoice.devise} à échéance`,
          dueDate: invoice.prochaineEcheance,
          reminderDate: reminderDate,
          daysBeforeExpiry: settings.paymentDueDays,
          priority: 'high',
          createdBy: invoice.createdBy
        });

        console.log(`✅ Created Payment reminder for invoice ${invoice.invoiceNumber}`);
      }
    }

  } catch (error) {
    console.error('Error creating Payment reminders:', error);
  }
};

// Create Document Expiry reminders
const createDocumentExpiryReminders = async () => {
  try {
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + settings.documentExpiryDays);

    const Document = require('../models/Document');
    const documents = await Document.find({
      expiryDate: {
        $lte: thirtyDaysFromNow,
        $gte: new Date()
      }
    }).populate('clientId').populate('companyId');

    for (const document of documents) {
      const existingReminder = await Reminder.findOne({
        type: 'document_expiry',
        documentId: document._id,
        status: { $in: ['pending', 'sent'] }
      });

      if (!existingReminder) {
        const reminderDate = new Date(document.expiryDate);
        reminderDate.setDate(reminderDate.getDate() - settings.documentExpiryDays);

        await Reminder.create({
          type: 'document_expiry',
          clientId: document.clientId?._id,
          companyId: document.companyId?._id,
          documentId: document._id,
          title: `Document expirant - ${document.originalFilename}`,
          description: `Le document ${document.originalFilename} expire le ${document.expiryDate.toLocaleDateString('fr-FR')}`,
          dueDate: document.expiryDate,
          reminderDate: reminderDate,
          daysBeforeExpiry: settings.documentExpiryDays,
          priority: 'medium',
          createdBy: document.uploadedBy
        });

        console.log(`✅ Created Document expiry reminder for ${document.originalFilename}`);
      }
    }

  } catch (error) {
    console.error('Error creating Document expiry reminders:', error);
  }
};

// Clean up old completed reminders
const cleanupOldReminders = async () => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const result = await Reminder.deleteMany({
      status: 'completed',
      updatedAt: { $lt: thirtyDaysAgo }
    });

    if (result.deletedCount > 0) {
      console.log(`🧹 Cleaned up ${result.deletedCount} old completed reminders`);
    }

  } catch (error) {
    console.error('Error cleaning up old reminders:', error);
  }
};

// Manual trigger for testing
const manualTrigger = async () => {
  console.log('🚀 Manual reminder trigger');
  await checkReminders();
};

// Start the cron job
const startReminderService = () => {
  console.log(`⏰ Starting reminder service with schedule: ${settings.checkInterval}`);
  
  // Schedule the job
  cron.schedule(settings.checkInterval, checkReminders, {
    scheduled: true,
    timezone: "Europe/Paris"
  });

  // Run once immediately on start
  setTimeout(checkReminders, 5000); // Wait 5 seconds for DB connection

  console.log('✅ Reminder service started');
};

module.exports = {
  startReminderService,
  manualTrigger,
  updateSettings
};