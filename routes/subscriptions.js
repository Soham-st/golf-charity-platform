import express from "express";
import Stripe from "stripe";
import { supabase } from "../config/supabase.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// POST /api/subscriptions/create-checkout — start Stripe checkout
router.post("/create-checkout", protect, async (req, res) => {
  try {
    const { plan } = req.body; // "monthly" or "yearly"

    const priceId =
      plan === "yearly"
        ? process.env.STRIPE_YEARLY_PRICE_ID
        : process.env.STRIPE_MONTHLY_PRICE_ID;

    if (!priceId) {
      return res.status(400).json({ error: "Invalid plan selected" });
    }

    // Create or retrieve Stripe customer
    let customerId = req.user.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: req.user.email,
        name: req.user.name,
        metadata: { userId: req.user.id },
      });
      customerId = customer.id;

      await supabase
        .from("users")
        .update({ stripe_customer_id: customerId })
        .eq("id", req.user.id);
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.FRONTEND_URL}/dashboard?subscribed=true`,
      cancel_url: `${process.env.FRONTEND_URL}/subscribe?cancelled=true`,
      metadata: { userId: req.user.id, plan },
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error("Checkout error:", err);
    res.status(500).json({ error: "Failed to create checkout session" });
  }
});

// POST /api/subscriptions/cancel — cancel subscription
router.post("/cancel", protect, async (req, res) => {
  try {
    const { data: user } = await supabase
      .from("users")
      .select("stripe_subscription_id")
      .eq("id", req.user.id)
      .single();

    if (!user?.stripe_subscription_id) {
      return res.status(400).json({ error: "No active subscription found" });
    }

    await stripe.subscriptions.update(user.stripe_subscription_id, {
      cancel_at_period_end: true,
    });

    await supabase
      .from("users")
      .update({ subscription_status: "cancelling" })
      .eq("id", req.user.id);

    res.json({ message: "Subscription will cancel at end of billing period" });
  } catch (err) {
    console.error("Cancel error:", err);
    res.status(500).json({ error: "Failed to cancel subscription" });
  }
});

// GET /api/subscriptions/status — get current subscription info
router.get("/status", protect, async (req, res) => {
  try {
    const { data: user } = await supabase
      .from("users")
      .select("subscription_status, subscription_plan, subscription_renews_at, stripe_subscription_id")
      .eq("id", req.user.id)
      .single();

    res.json({
      status: user.subscription_status,
      plan: user.subscription_plan,
      renewsAt: user.subscription_renews_at,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch subscription status" });
  }
});

export default router;