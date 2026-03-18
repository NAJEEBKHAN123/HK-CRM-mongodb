// controllers/authController.js
const User = require('../models/User');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const jwt = require('jsonwebtoken');
const { logActivity } = require('../utils/logger');
const { sendEmail } = require('../utils/email');
const crypto = require('crypto');

// Generate JWT Token
const generateToken = (user) => {
  return jwt.sign(
    { 
      id: user._id, 
      email: user.email,
      role: user.role,
      nom: user.nom,
      prenom: user.prenom
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE || '15m' }
  );
};

// Generate Refresh Token
const generateRefreshToken = (user) => {
  return jwt.sign(
    { id: user._id },
    process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET + 'refresh',
    { expiresIn: '7d' }
  );
};

// @desc    Register user with 2FA setup (Section 6 - 2FA mandatory)
// @route   POST /api/auth/register
// @access  Public (but should be restricted in production)
exports.register = async (req, res) => {
  try {
    const { email, password, nom, prenom, role } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ 
        message: 'Un utilisateur avec cet email existe déjà' 
      });
    }

    // Generate 2FA secret (mandatory as per docs)
    const secret = speakeasy.generateSecret({
      name: `HK Client Manager (${email})`,
      issuer: 'HK Client Manager'
    });

    // Create user with 2FA secret
    const user = new User({
      email,
      password,
      nom,
      prenom,
      role: role || 'assistant',
      twoFactorSecret: secret.base32,
      twoFactorEnabled: true, // Mandatory
      twoFactorVerified: false
    });

    await user.save();

    // Generate QR code for Google Authenticator
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    // Log activity
    await logActivity({
      userId: user._id,
      userEmail: user.email,
      userRole: user.role,
      action: 'CREATE',
      entityType: 'user',
      entityId: user._id,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent'),
      status: 'success'
    });

    res.status(201).json({
      message: 'Utilisateur créé avec succès. Scannez le QR code avec Google Authenticator.',
      user: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role
      },
      qrCode: qrCodeUrl,
      secret: secret.base32 // Only shown once!
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de l\'inscription',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Login with email, password and 2FA token
// @route   POST /api/auth/login
// @access  Public
exports.login = async (req, res) => {
  try {
    const { email, password, token } = req.body;

    // Find user
    const user = await User.findOne({ email });
    if (!user) {
      // Log failed attempt
      await logActivity({
        userId: null,
        userEmail: email,
        action: 'LOGIN',
        status: 'failure',
        errorMessage: 'User not found',
        ipAddress: req.ip,
        userAgent: req.get('User-Agent')
      });
      
      return res.status(401).json({ 
        message: 'Email ou mot de passe incorrect' 
      });
    }

    // Check if account is locked (brute force protection)
    if (user.isLocked()) {
      return res.status(423).json({ 
        message: 'Compte temporairement verrouillé. Réessayez dans 15 minutes.' 
      });
    }

    // Verify password
    const validPassword = await user.comparePassword(password);
    if (!validPassword) {
      // Increment login attempts
      await user.incLoginAttempts();
      
      // Log failed attempt
      await logActivity({
        userId: user._id,
        userEmail: user.email,
        action: 'LOGIN',
        status: 'failure',
        errorMessage: 'Invalid password',
        ipAddress: req.ip,
        userAgent: req.get('User-Agent')
      });
      
      return res.status(401).json({ 
        message: 'Email ou mot de passe incorrect' 
      });
    }

    // Verify 2FA token (mandatory as per docs)
    const verified = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token: token,
      window: 2 // Allow 2 steps (30 seconds each) for time drift
    });

    if (!verified) {
      // Log failed 2FA attempt
      await logActivity({
        userId: user._id,
        userEmail: user.email,
        action: '2FA_VERIFY',
        status: 'failure',
        errorMessage: 'Invalid 2FA token',
        ipAddress: req.ip,
        userAgent: req.get('User-Agent')
      });
      
      return res.status(401).json({ 
        message: 'Code 2FA invalide' 
      });
    }

    // Check if 2FA is verified for this device
    if (!user.twoFactorVerified) {
      user.twoFactorVerified = true;
    }

    // Reset login attempts on successful login
    await user.resetLoginAttempts();

    // Update last login
    user.lastLogin = new Date();
    user.lastLoginIP = req.ip;
    await user.save();

    // Generate tokens
    const accessToken = generateToken(user);
    const refreshToken = generateRefreshToken(user);

    // Set cookies
    res.cookie('token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000 // 15 minutes
    });

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    // Log successful login
    await logActivity({
      userId: user._id,
      userEmail: user.email,
      userRole: user.role,
      action: 'LOGIN',
      status: 'success',
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({
      success: true,
      message: 'Connexion réussie',
      user: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role,
        twoFactorVerified: user.twoFactorVerified
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la connexion',
      error: process.env.NODE_ENV === 'development' ? error.message : {}
    });
  }
};

// @desc    Verify 2FA setup (first time)
// @route   POST /api/auth/verify-2fa
// @access  Private
exports.verify2FA = async (req, res) => {
  try {
    const { token } = req.body;
    const userId = req.user?.id; // Will come from auth middleware

    if (!userId) {
      return res.status(401).json({ message: 'Non authentifié' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    // Verify token
    const verified = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token: token,
      window: 2
    });

    if (!verified) {
      return res.status(401).json({ message: 'Code 2FA invalide' });
    }

    user.twoFactorVerified = true;
    await user.save();

    // Log activity
    await logActivity({
      userId: user._id,
      userEmail: user.email,
      action: '2FA_VERIFY',
      status: 'success',
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({ 
      success: true, 
      message: '2FA vérifié avec succès' 
    });

  } catch (error) {
    console.error('2FA verification error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la vérification 2FA' 
    });
  }
};

// @desc    Logout user
// @route   POST /api/auth/logout
// @access  Private
exports.logout = async (req, res) => {
  try {
    // Log activity if user is logged in
    if (req.user) {
      await logActivity({
        userId: req.user.id,
        userEmail: req.user.email,
        action: 'LOGOUT',
        status: 'success',
        ipAddress: req.ip,
        userAgent: req.get('User-Agent')
      });
    }

    // Clear cookies
    res.clearCookie('token');
    res.clearCookie('refreshToken');

    res.json({ 
      success: true, 
      message: 'Déconnexion réussie' 
    });

  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la déconnexion' 
    });
  }
};

// @desc    Refresh access token
// @route   POST /api/auth/refresh-token
// @access  Public (with refresh token)
exports.refreshToken = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({ message: 'Token de rafraîchissement manquant' });
    }

    // Verify refresh token
    const decoded = jwt.verify(
      refreshToken, 
      process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET + 'refresh'
    );

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ message: 'Utilisateur non trouvé' });
    }

    // Generate new access token
    const accessToken = generateToken(user);

    res.cookie('token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000 // 15 minutes
    });

    res.json({ 
      success: true, 
      message: 'Token rafraîchi' 
    });

  } catch (error) {
    console.error('Refresh token error:', error);
    res.status(401).json({ 
      message: 'Token de rafraîchissement invalide ou expiré' 
    });
  }
};

// @desc    Forgot password
// @route   POST /api/auth/forgot-password
// @access  Public
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email });
    if (!user) {
      // Don't reveal if user exists or not for security
      return res.json({ 
        message: 'Si cet email existe, un lien de réinitialisation a été envoyé' 
      });
    }

    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenExpiry = Date.now() + 3600000; // 1 hour

    user.resetPasswordToken = crypto
      .createHash('sha256')
      .update(resetToken)
      .digest('hex');
    user.resetPasswordExpire = resetTokenExpiry;
    await user.save();

    // Send email (in French)
    const resetUrl = `${process.env.CLIENT_URL}/reset-password/${resetToken}`;
    const message = `
      <h2>Réinitialisation de mot de passe</h2>
      <p>Vous avez demandé la réinitialisation de votre mot de passe.</p>
      <p>Cliquez sur le lien ci-dessous pour continuer (valable 1 heure):</p>
      <a href="${resetUrl}" style="display: inline-block; padding: 10px 20px; background-color: #007bff; color: white; text-decoration: none; border-radius: 5px;">Réinitialiser mon mot de passe</a>
      <p>Si vous n'avez pas demandé cette réinitialisation, ignorez cet email.</p>
      <p>Lien direct: ${resetUrl}</p>
    `;

    await sendEmail(user.email, '🔐 Réinitialisation de mot de passe', message);

    res.json({ 
      message: 'Si cet email existe, un lien de réinitialisation a été envoyé' 
    });

  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la demande de réinitialisation' 
    });
  }
};

// @desc    Reset password
// @route   POST /api/auth/reset-password
// @access  Public
exports.resetPassword = async (req, res) => {
  try {
    const { token, password } = req.body;

    // Hash token
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({ 
        message: 'Token invalide ou expiré' 
      });
    }

    // Set new password
    user.password = password;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    // Log activity
    await logActivity({
      userId: user._id,
      userEmail: user.email,
      action: 'UPDATE',
      entityType: 'user',
      entityId: user._id,
      changes: { fields: ['password'] },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.json({ 
      success: true, 
      message: 'Mot de passe réinitialisé avec succès' 
    });

  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la réinitialisation du mot de passe' 
    });
  }
};

// @desc    Get current user info
// @route   GET /api/auth/me
// @access  Private
exports.getMe = async (req, res) => {
  try {
    // User is attached by auth middleware
    const user = await User.findById(req.user.id)
      .select('-password -twoFactorSecret -resetPasswordToken -resetPasswordExpire');

    if (!user) {
      return res.status(404).json({ message: 'Utilisateur non trouvé' });
    }

    res.json({
      success: true,
      user: {
        id: user._id,
        email: user.email,
        nom: user.nom,
        prenom: user.prenom,
        role: user.role,
        twoFactorEnabled: user.twoFactorEnabled,
        twoFactorVerified: user.twoFactorVerified,
        lastLogin: user.lastLogin,
        createdAt: user.createdAt
      }
    });

  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ 
      message: 'Erreur lors de la récupération des informations' 
    });
  }
};