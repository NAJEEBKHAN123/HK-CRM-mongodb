// scripts/createAdmin.js
const mongoose = require('mongoose');
const speakeasy = require('speakeasy');
const User = require('../models/User');
require('dotenv').config();

const createAdminUser = async () => {
  try {
    // Connect to database
    await mongoose.connect(process.env.MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true
    });

    console.log('📦 Connected to MongoDB');

    // Check if admin already exists
    const adminExists = await User.findOne({ email: process.env.ADMIN_EMAIL });
    
    if (adminExists) {
      console.log('✅ Admin user already exists');
      process.exit(0);
    }

    // Generate 2FA secret
    const secret = speakeasy.generateSecret({
      name: `HK Client Manager (${process.env.ADMIN_EMAIL})`,
      issuer: 'HK Client Manager'
    });

    // Create admin user
    const admin = new User({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
      nom: 'Admin',
      prenom: 'System',
      role: 'admin',
      twoFactorSecret: secret.base32,
      twoFactorEnabled: true,
      twoFactorVerified: false
    });

    await admin.save();

    console.log('🎉 Admin user created successfully!');
    console.log('📧 Email:', process.env.ADMIN_EMAIL);
    console.log('🔐 2FA Secret:', secret.base32);
    console.log('📱 Scan this QR code with Google Authenticator:');
    
    // Generate QR code URL for display
    const QRCode = require('qrcode');
    const qrCodeUrl = await QRCode.toString(secret.otpauth_url, { type: 'terminal' });
    console.log(qrCodeUrl);

    process.exit(0);

  } catch (error) {
    console.error('❌ Error creating admin user:', error);
    process.exit(1);
  }
};

createAdminUser();