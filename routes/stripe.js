import express from "express";
import Stripe from "stripe";
import { supabase } from "../config/supabase.js";

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// POST /api/stripe/webhook — Stripe sends events here
router.post("/webhook", async (req, res) => {
  const sig = req.headers["stripe-signature"];
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("Webhook signature error:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const userId = session.metadata?.userId;
        if (!userId) break;

        // Get subscription details from Stripe
        const subscription = await stripe.subscriptions.retrieve(session.subscription);
        const plan = session.metadata?.plan || "monthly";

        await supabase
          .from("users")
          .update({
            subscription_status: "active",
            subscription_plan: plan,
            stripe_subscription_id: subscription.id,
            subscription_renews_at: new Date(subscription.current_period_end * 1000).toISOString(),
          })
          .eq("id", userId);

        // Record in subscriptions table
        await supabase.from("subscriptions").insert({
          user_id: userId,
          stripe_subscription_id: subscription.id,
          plan,
          status: "active",
          current_period_end: new Date(subscription.current_period_end * 1000).toISOString(),
        });

        // Calculate and record charity contribution
        const amount = subscription.items.data[0].price.unit_amount / 100;
        const { data: user } = await supabase
          .from("users")
          .select("charity_id, charity_percentage")
          .eq("id", userId)
          .single();

        if (user?.charity_id) {
          const contribution = (amount * (user.charity_percentage / 100)).toFixed(2);
          await supabase.from("charity_contributions").insert({
            user_id: userId,
            charity_id: user.charity_id,
            amount: parseFloat(contribution),
            subscription_amount: amount,
          });
        }
        break;
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object;
        // Update renewal date on successful payment
        if (invoice.subscription) {
          const subscription = await stripe.subscriptions.retrieve(invoice.subscription);
          await supabase
            .from("users")
            .update({
              subscription_status: "active",
              subscription_renews_at: new Date(subscription.current_period_end * 1000).toISOString(),
            })
            .eq("stripe_subscription_id", invoice.subscription);
        }
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        await supabase
          .from("users")
          .update({ subscription_status: "inactive", stripe_subscription_id: null })
          .eq("stripe_subscription_id", subscription.id);
        break;
      }

      case "customer.subscription.updated": {
        const subscription = event.data.object;
        const status = subscription.cancel_at_period_end ? "cancelling" : "active";
        await supabase
          .from("users")
          .update({ subscription_status: status })
          .eq("stripe_subscription_id", subscription.id);
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Webhook processing error:", err);
    res.status(500).json({ error: "Webhook processing failed" });
  }
});

export default router;