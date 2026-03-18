// middleware/auth.js
const jwt = require('jsonwebtoken');
const User = require('../models/User');

const protect = async (req, res, next) => {
  try {
    // Get token from cookie
    const token = req.cookies.token;

    if (!token) {
      return res.status(401).json({ 
        message: 'Non autorisé - Token manquant' 
      });
    }

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Get user from token
    const user = await User.findById(decoded.id)
      .select('-password -twoFactorSecret');

    if (!user) {
      return res.status(401).json({ 
        message: 'Non autorisé - Utilisateur non trouvé' 
      });
    }

    if (!user.isActive) {
      return res.status(401).json({ 
        message: 'Compte désactivé' 
      });
    }

    // Check if 2FA is verified
    if (!user.twoFactorVerified) {
      return res.status(401).json({ 
        message: '2FA non vérifié' 
      });
    }

    // Attach user to request
    req.user = {
      id: user._id,
      email: user.email,
      role: user.role,
      nom: user.nom,
      prenom: user.prenom
    };

    next();

  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        message: 'Session expirée' 
      });
    }
    
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        message: 'Token invalide' 
      });
    }

    console.error('Auth middleware error:', error);
    res.status(500).json({ 
      message: 'Erreur d\'authentification' 
    });
  }
};

// Optional auth - doesn't require token but attaches user if present
const optionalAuth = async (req, res, next) => {
  try {
    const token = req.cookies.token;

    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id)
        .select('-password -twoFactorSecret');

      if (user && user.isActive && user.twoFactorVerified) {
        req.user = {
          id: user._id,
          email: user.email,
          role: user.role,
          nom: user.nom,
          prenom: user.prenom
        };
      }
    }

    next();

  } catch (error) {
    // Just continue without user
    next();
  }
};

module.exports = { protect, optionalAuth };