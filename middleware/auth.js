import jwt from "jsonwebtoken";
import { supabase } from "../config/supabase.js";

export const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "No token provided" });
    }
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { data: user, error } = await supabase
      .from("users")
      .select("id, email, name, role, subscription_status, charity_id, charity_percentage")
      .eq("id", decoded.id)
      .single();
    if (error || !user) {
      return res.status(401).json({ error: "User not found" });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
};

export const requireSubscription = (req, res, next) => {
  if (req.user.subscription_status !== "active") {
    return res.status(403).json({ error: "Active subscription required" });
  }
  next();
};