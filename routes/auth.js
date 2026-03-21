import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { supabase } from "../config/supabase.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();

// Helper: generate JWT
const generateToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: "7d" });

// POST /api/auth/register
router.post("/register", async (req, res) => {
  try {
    const { name, email, password, charityId, charityPercentage } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: "Name, email and password are required" });
    }

    // Check duplicate
    const { data: existing } = await supabase
      .from("users")
      .select("id")
      .eq("email", email)
      .single();

    if (existing) {
      return res.status(400).json({ error: "Email already registered" });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const { data: user, error } = await supabase
      .from("users")
      .insert({
        name,
        email,
        password: hashedPassword,
        role: "subscriber",
        subscription_status: "inactive",
        charity_id: charityId || null,
        charity_percentage: charityPercentage || 10,
      })
      .select("id, name, email, role, subscription_status")
      .single();

    if (error) throw error;

    res.status(201).json({
      message: "Account created successfully",
      token: generateToken(user.id),
      user: { id: user.id, name: user.name, email: user.email, role: user.role, subscription_status: user.subscription_status },
    });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "Registration failed" });
  }
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }

    const { data: user, error } = await supabase
      .from("users")
      .select("id, name, email, password, role, subscription_status")
      .eq("email", email)
      .single();

    if (error || !user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    res.json({
      message: "Login successful",
      token: generateToken(user.id),
      user: { id: user.id, name: user.name, email: user.email, role: user.role, subscription_status: user.subscription_status },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Login failed" });
  }
});

// GET /api/auth/me — get current user
router.get("/me", protect, (req, res) => {
  res.json({ user: req.user });
});

// PATCH /api/auth/profile — update profile
router.patch("/profile", protect, async (req, res) => {
  try {
    const { name, charityId, charityPercentage } = req.body;

    const updates = {};
    if (name) updates.name = name;
    if (charityId !== undefined) updates.charity_id = charityId;
    if (charityPercentage !== undefined) {
      if (charityPercentage < 10 || charityPercentage > 100) {
        return res.status(400).json({ error: "Charity percentage must be between 10 and 100" });
      }
      updates.charity_percentage = charityPercentage;
    }

    const { data, error } = await supabase
      .from("users")
      .update(updates)
      .eq("id", req.user.id)
      .select("id, name, email, role, subscription_status, charity_id, charity_percentage")
      .single();

    if (error) throw error;
    res.json({ user: data });
  } catch (err) {
    console.error("Profile update error:", err);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

export default router;