import express from "express";
import { supabase } from "../config/supabase.js";
import { protect } from "../middleware/auth.js";
import { adminOnly } from "../middleware/admin.js";

const router = express.Router();

router.use(protect, adminOnly);

router.get("/stats", async (_req, res) => {
  try {
    const [usersRes, activeRes, charityRes, drawRes] = await Promise.all([
      supabase.from("users").select("id", { count: "exact" }),
      supabase.from("users").select("id", { count: "exact" }).eq("subscription_status", "active"),
      supabase.from("charity_contributions").select("amount"),
      supabase.from("draws").select("jackpot_amount", { count: "exact" }).eq("status", "published"),
    ]);
    const totalCharity = charityRes.data?.reduce((sum, r) => sum + r.amount, 0) || 0;
    const totalPrizePool = drawRes.data?.reduce((sum, r) => sum + r.jackpot_amount, 0) || 0;
    res.json({
      totalUsers: usersRes.count || 0,
      activeSubscribers: activeRes.count || 0,
      totalCharityContributions: parseFloat(totalCharity.toFixed(2)),
      totalDraws: drawRes.count || 0,
      totalPrizePool: parseFloat(totalPrizePool.toFixed(2)),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch stats" });
  }
});

router.get("/users", async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const from = (page - 1) * limit;
    const { data, count, error } = await supabase
      .from("users")
      .select("id, name, email, role, subscription_status, subscription_plan, created_at, charity_id", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, from + limit - 1);
    if (error) throw error;
    res.json({ users: data, total: count, page, limit });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

router.get("/users/:id", async (req, res) => {
  try {
    const [userRes, scoresRes] = await Promise.all([
      supabase.from("users").select("*").eq("id", req.params.id).single(),
      supabase.from("scores").select("*").eq("user_id", req.params.id).order("date", { ascending: false }),
    ]);
    if (userRes.error) return res.status(404).json({ error: "User not found" });
    res.json({ user: userRes.data, scores: scoresRes.data });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch user" });
  }
});

router.patch("/users/:id", async (req, res) => {
  try {
    const { name, role, subscription_status } = req.body;
    const updates = {};
    if (name) updates.name = name;
    if (role) updates.role = role;
    if (subscription_status) updates.subscription_status = subscription_status;
    const { data, error } = await supabase.from("users").update(updates).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json({ user: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to update user" });
  }
});

router.get("/winners", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("winners")
      .select("*, users(name, email), draws(draw_numbers, draw_date)")
      .order("created_at", { ascending: false });
    if (error) throw error;
    res.json({ winners: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch winners" });
  }
});

router.patch("/winners/:id/verify", async (req, res) => {
  try {
    const { status } = req.body;
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({ error: "Status must be approved or rejected" });
    }
    const { data, error } = await supabase.from("winners").update({ verification_status: status }).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json({ winner: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to verify winner" });
  }
});

router.patch("/winners/:id/payout", async (req, res) => {
  try {
    const { data, error } = await supabase.from("winners").update({ payment_status: "paid", paid_at: new Date().toISOString() }).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json({ winner: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to mark payout" });
  }
});

export default router;