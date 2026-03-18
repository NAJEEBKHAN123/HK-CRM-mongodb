// routes/index.js
const express = require('express');
const router = express.Router();

const authRoutes = require('./authRoutes');
const clientRoutes = require('./clientRoutes');
const companyRoutes = require('./companyRoutes');
const documentRoutes = require('./documentRoutes');
const invoiceRoutes = require('./invoiceRoutes');
const reminderRoutes = require('./reminderRoutes');
const userRoutes = require('./userRoutes');
const dashboardRoutes = require('./dashboardRoutes');

// All routes are prefixed with /api in server.js
router.use('/auth', authRoutes);
router.use('/clients', clientRoutes);
router.use('/companies', companyRoutes);
router.use('/documents', documentRoutes);
router.use('/invoices', invoiceRoutes);
router.use('/reminders', reminderRoutes);
router.use('/users', userRoutes);
router.use('/dashboard', dashboardRoutes);

module.exports = router;