import express from "express";
import { supabase } from "../config/supabase.js";
import { protect } from "../middleware/auth.js";
import { adminOnly } from "../middleware/admin.js";

const router = express.Router();

// ─── Helper: generate 5 draw numbers ───────────────────────────────────────

// Random mode: 5 unique random numbers between 1-45
const randomDraw = () => {
  const nums = new Set();
  while (nums.size < 5) {
    nums.add(Math.floor(Math.random() * 45) + 1);
  }
  return [...nums].sort((a, b) => a - b);
};

// Algorithmic mode: weighted by frequency of user scores (rare scores more likely to win)
const algorithmicDraw = async () => {
  const { data: scores } = await supabase.from("scores").select("score");

  if (!scores || scores.length === 0) return randomDraw();

  // Count frequency of each score
  const freq = {};
  scores.forEach(({ score }) => {
    freq[score] = (freq[score] || 0) + 1;
  });

  // Build weighted pool — less frequent scores get more weight
  const maxFreq = Math.max(...Object.values(freq));
  const pool = [];
  for (let i = 1; i <= 45; i++) {
    const weight = maxFreq - (freq[i] || 0) + 1;
    for (let w = 0; w < weight; w++) pool.push(i);
  }

  const nums = new Set();
  while (nums.size < 5) {
    nums.add(pool[Math.floor(Math.random() * pool.length)]);
  }
  return [...nums].sort((a, b) => a - b);
};

// ─── Helper: calculate prize pool ──────────────────────────────────────────

const calculatePrizePool = async () => {
  const { count } = await supabase
    .from("users")
    .select("id", { count: "exact" })
    .eq("subscription_status", "active");

  const activeSubscribers = count || 0;
  const monthlyRate = 9.99; // £ per subscriber per month (adjust as needed)
  const totalPool = activeSubscribers * monthlyRate * 0.6; // 60% goes to prizes

  return {
    total: parseFloat(totalPool.toFixed(2)),
    jackpot: parseFloat((totalPool * 0.4).toFixed(2)),      // 40%
    fourMatch: parseFloat((totalPool * 0.35).toFixed(2)),   // 35%
    threeMatch: parseFloat((totalPool * 0.25).toFixed(2)),  // 25%
    subscribers: activeSubscribers,
  };
};

// ─── Helper: check how many numbers a user matched ─────────────────────────

const checkUserMatch = (userScores, drawNumbers) => {
  if (!userScores || userScores.length < 5) return 0;
  const userSet = new Set(userScores.map((s) => s.score));
  return drawNumbers.filter((n) => userSet.has(n)).length;
};

// ─── Routes ────────────────────────────────────────────────────────────────

// GET /api/draws — get all published draws (public)
router.get("/", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("draws")
      .select("id, draw_numbers, draw_date, status, jackpot_amount, four_match_amount, three_match_amount, rolled_over")
      .eq("status", "published")
      .order("draw_date", { ascending: false })
      .limit(12);

    if (error) throw error;
    res.json({ draws: data });
  } catch (err) {
    console.error("Get draws error:", err);
    res.status(500).json({ error: "Failed to fetch draws" });
  }
});

// GET /api/draws/latest — most recent published draw
router.get("/latest", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("draws")
      .select("*")
      .eq("status", "published")
      .order("draw_date", { ascending: false })
      .limit(1)
      .single();

    if (error && error.code !== "PGRST116") throw error;
    res.json({ draw: data || null });
  } catch (err) {
    console.error("Latest draw error:", err);
    res.status(500).json({ error: "Failed to fetch latest draw" });
  }
});

// GET /api/draws/:id/my-result — check if logged-in user won this draw
router.get("/:id/my-result", protect, async (req, res) => {
  try {
    const { data: draw } = await supabase
      .from("draws")
      .select("draw_numbers")
      .eq("id", req.params.id)
      .single();

    if (!draw) return res.status(404).json({ error: "Draw not found" });

    const { data: scores } = await supabase
      .from("scores")
      .select("score")
      .eq("user_id", req.user.id);

    const matched = checkUserMatch(scores, draw.draw_numbers);
    const prize = matched >= 5 ? "jackpot" : matched === 4 ? "4-match" : matched === 3 ? "3-match" : null;

    res.json({ matched, prize });
  } catch (err) {
    res.status(500).json({ error: "Failed to check result" });
  }
});

// ─── Admin only routes ──────────────────────────────────────────────────────

// POST /api/draws/simulate — run a simulation (not saved)
router.post("/simulate", protect, adminOnly, async (req, res) => {
  try {
    const { mode = "random" } = req.body;
    const numbers = mode === "algorithmic" ? await algorithmicDraw() : randomDraw();
    const prizePool = await calculatePrizePool();
    res.json({ numbers, prizePool, mode, simulated: true });
  } catch (err) {
    console.error("Simulate error:", err);
    res.status(500).json({ error: "Simulation failed" });
  }
});

// POST /api/draws/create — create and optionally publish a draw
router.post("/create", protect, adminOnly, async (req, res) => {
  try {
    const { mode = "random", drawDate, publish = false } = req.body;

    if (!drawDate) return res.status(400).json({ error: "drawDate is required" });

    const numbers = mode === "algorithmic" ? await algorithmicDraw() : randomDraw();
    const prizePool = await calculatePrizePool();

    // Check for rollover from previous unclaimed jackpot
    const { data: lastDraw } = await supabase
      .from("draws")
      .select("jackpot_amount, rolled_over")
      .eq("status", "published")
      .order("draw_date", { ascending: false })
      .limit(1)
      .single();

    // Check if previous jackpot was unclaimed
    const { count: jackpotWinners } = await supabase
      .from("winners")
      .select("id", { count: "exact" })
      .eq("prize_type", "jackpot")
      .not("draw_id", "is", null);

    const rolloverAmount = lastDraw && jackpotWinners === 0 ? (lastDraw.jackpot_amount || 0) : 0;
    const jackpotTotal = prizePool.jackpot + rolloverAmount;

    const { data: draw, error } = await supabase
      .from("draws")
      .insert({
        draw_numbers: numbers,
        draw_date: drawDate,
        mode,
        status: publish ? "published" : "draft",
        jackpot_amount: jackpotTotal,
        four_match_amount: prizePool.fourMatch,
        three_match_amount: prizePool.threeMatch,
        rolled_over: rolloverAmount > 0,
        active_subscribers: prizePool.subscribers,
      })
      .select()
      .single();

    if (error) throw error;

    // If publishing, process winners automatically
    if (publish) {
      await processWinners(draw);
    }

    res.status(201).json({ draw, prizePool });
  } catch (err) {
    console.error("Create draw error:", err);
    res.status(500).json({ error: "Failed to create draw" });
  }
});

// POST /api/draws/:id/publish — publish an existing draft draw
router.post("/:id/publish", protect, adminOnly, async (req, res) => {
  try {
    const { data: draw, error: fetchError } = await supabase
      .from("draws")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (fetchError || !draw) return res.status(404).json({ error: "Draw not found" });
    if (draw.status === "published") return res.status(400).json({ error: "Already published" });

    await processWinners(draw);

    const { data: updated, error } = await supabase
      .from("draws")
      .update({ status: "published" })
      .eq("id", req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ draw: updated });
  } catch (err) {
    console.error("Publish draw error:", err);
    res.status(500).json({ error: "Failed to publish draw" });
  }
});

// ─── Internal: process winners for a draw ──────────────────────────────────

async function processWinners(draw) {
  // Get all active subscribers with their 5 scores
  const { data: users } = await supabase
    .from("users")
    .select("id, name, email")
    .eq("subscription_status", "active");

  if (!users) return;

  const winnerInserts = [];

  for (const user of users) {
    const { data: scores } = await supabase
      .from("scores")
      .select("score")
      .eq("user_id", user.id);

    const matched = checkUserMatch(scores, draw.draw_numbers);

    if (matched >= 3) {
      winnerInserts.push({
        draw_id: draw.id,
        user_id: user.id,
        matched_count: matched,
        prize_type: matched >= 5 ? "jackpot" : matched === 4 ? "4-match" : "3-match",
        payment_status: "pending",
      });
    }
  }

  if (winnerInserts.length > 0) {
    await supabase.from("winners").insert(winnerInserts);
  }
}

export default router;