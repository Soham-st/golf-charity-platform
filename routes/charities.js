import express from "express";
import { supabase } from "../config/supabase.js";
import { protect } from "../middleware/auth.js";
import { adminOnly } from "../middleware/admin.js";

const router = express.Router();

// GET /api/charities — list all active charities
router.get("/", async (req, res) => {
  try {
    const { search } = req.query;

    let query = supabase
      .from("charities")
      .select("id, name, description, image_url, website, featured, category")
      .eq("active", true)
      .order("featured", { ascending: false })
      .order("name");

    if (search) {
      query = query.ilike("name", `%${search}%`);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ charities: data });
  } catch (err) {
    console.error("Get charities error:", err);
    res.status(500).json({ error: "Failed to fetch charities" });
  }
});

// GET /api/charities/:id — single charity
router.get("/:id", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("charities")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (error) return res.status(404).json({ error: "Charity not found" });
    res.json({ charity: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch charity" });
  }
});

// POST /api/charities — admin: create charity
router.post("/", protect, adminOnly, async (req, res) => {
  try {
    const { name, description, imageUrl, website, category, featured } = req.body;

    if (!name || !description) {
      return res.status(400).json({ error: "Name and description are required" });
    }

    const { data, error } = await supabase
      .from("charities")
      .insert({ name, description, image_url: imageUrl, website, category, featured: featured || false, active: true })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ charity: data });
  } catch (err) {
    console.error("Create charity error:", err);
    res.status(500).json({ error: "Failed to create charity" });
  }
});

// PUT /api/charities/:id — admin: update charity
router.put("/:id", protect, adminOnly, async (req, res) => {
  try {
    const { name, description, imageUrl, website, category, featured, active } = req.body;

    const updates = {};
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (imageUrl !== undefined) updates.image_url = imageUrl;
    if (website !== undefined) updates.website = website;
    if (category !== undefined) updates.category = category;
    if (featured !== undefined) updates.featured = featured;
    if (active !== undefined) updates.active = active;

    const { data, error } = await supabase
      .from("charities")
      .update(updates)
      .eq("id", req.params.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ charity: data });
  } catch (err) {
    res.status(500).json({ error: "Failed to update charity" });
  }
});

// DELETE /api/charities/:id — admin: soft delete
router.delete("/:id", protect, adminOnly, async (req, res) => {
  try {
    const { error } = await supabase
      .from("charities")
      .update({ active: false })
      .eq("id", req.params.id);

    if (error) throw error;
    res.json({ message: "Charity deactivated" });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete charity" });
  }
});

export default router;