import express from "express";
import { supabase } from "../config/supabase.js";
import { protect, requireSubscription } from "../middleware/auth.js";

const router = express.Router();

// GET /api/scores — get user's scores (newest first)
router.get("/", protect, requireSubscription, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("scores")
      .select("id, score, date, created_at")
      .eq("user_id", req.user.id)
      .order("date", { ascending: false })
      .limit(5);

    if (error) throw error;
    res.json({ scores: data });
  } catch (err) {
    console.error("Get scores error:", err);
    res.status(500).json({ error: "Failed to fetch scores" });
  }
});

// POST /api/scores — add new score (rolling 5 logic)
router.post("/", protect, requireSubscription, async (req, res) => {
  try {
    const { score, date } = req.body;

    if (score === undefined || !date) {
      return res.status(400).json({ error: "Score and date are required" });
    }
    if (score < 1 || score > 45) {
      return res.status(400).json({ error: "Score must be between 1 and 45 (Stableford format)" });
    }

    // Count existing scores for this user
    const { data: existing, error: fetchError } = await supabase
      .from("scores")
      .select("id, date")
      .eq("user_id", req.user.id)
      .order("date", { ascending: true }); // oldest first

    if (fetchError) throw fetchError;

    // If already 5 scores, delete the oldest one
    if (existing && existing.length >= 5) {
      const oldestId = existing[0].id;
      const { error: deleteError } = await supabase
        .from("scores")
        .delete()
        .eq("id", oldestId);
      if (deleteError) throw deleteError;
    }

    // Insert new score
    const { data: newScore, error: insertError } = await supabase
      .from("scores")
      .insert({ user_id: req.user.id, score, date })
      .select("id, score, date, created_at")
      .single();

    if (insertError) throw insertError;

    res.status(201).json({ message: "Score added successfully", score: newScore });
  } catch (err) {
    console.error("Add score error:", err);
    res.status(500).json({ error: "Failed to add score" });
  }
});

// PUT /api/scores/:id — edit a score
router.put("/:id", protect, requireSubscription, async (req, res) => {
  try {
    const { score, date } = req.body;
    const { id } = req.params;

    if (score !== undefined && (score < 1 || score > 45)) {
      return res.status(400).json({ error: "Score must be between 1 and 45" });
    }

    // Make sure score belongs to this user
    const { data: existing } = await supabase
      .from("scores")
      .select("id")
      .eq("id", id)
      .eq("user_id", req.user.id)
      .single();

    if (!existing) {
      return res.status(404).json({ error: "Score not found" });
    }

    const updates = {};
    if (score !== undefined) updates.score = score;
    if (date) updates.date = date;

    const { data, error } = await supabase
      .from("scores")
      .update(updates)
      .eq("id", id)
      .select("id, score, date, created_at")
      .single();

    if (error) throw error;
    res.json({ message: "Score updated", score: data });
  } catch (err) {
    console.error("Update score error:", err);
    res.status(500).json({ error: "Failed to update score" });
  }
});

export default router;