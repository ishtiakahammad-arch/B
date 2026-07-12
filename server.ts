import express from "express";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import usersRouter from "./src/api/users.js";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

let ai: GoogleGenAI | null = null;
try {
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey) {
    ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
} catch (err) {
  console.error("Failed to initialize GoogleGenAI", err);
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Trust proxy for reverse proxy setups (like Cloud Run) to get correct client IPs
  app.set("trust proxy", 1);

  // Security Middlewares
  app.use(helmet({
    contentSecurityPolicy: false, // Disabled for Vite development
    crossOriginEmbedderPolicy: false,
  }));
  
  app.use(cors({
    origin: process.env.NODE_ENV === 'production' ? process.env.APP_URL : '*',
    credentials: true
  }));

  // Rate limiting to prevent brute-force attacks
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // limit each IP to 100 requests per windowMs
    message: "Too many requests from this IP, please try again after 15 minutes",
    validate: false // Disable runtime validation checks since we're behind a custom proxy/load balancer
  });
  app.use("/api/", limiter);

  app.use(express.json({ limit: '10kb' })); // Limit body size to prevent payload too large attacks

  // API routes
  app.use("/api/users", usersRouter);

  app.post("/api/ai/chat", async (req, res) => {
    try {
      const { message, history } = req.body;
      if (!message) {
        return res.status(400).json({ error: "Message is required" });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.json({
          text: `Hello! I am Bizora AI, your business assistant. Currently, the Gemini API key is not configured in Secrets, but I can still assist you offline! You asked: "${message}". How else can I help you today?`
        });
      }

      if (!ai) {
        ai = new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            }
          }
        });
      }

      // Format chat contents for history
      const contents = [];
      if (history && Array.isArray(history)) {
        for (const h of history) {
          contents.push({
            role: h.role === 'user' ? 'user' : 'model',
            parts: [{ text: h.text }]
          });
        }
      }
      contents.push({
        role: 'user',
        parts: [{ text: message }]
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: "You are the Bizora Smart Business Assistant, an advanced AI designed to help retail and ERP store owners manage, optimize, and grow their businesses. Be concise, highly professional, encouraging, and provide concrete actionable insights about retail business management, sales analysis, marketing, inventory, and customer support."
        }
      });

      res.json({ text: response.text });
    } catch (error: any) {
      console.error("Gemini API Error:", error);
      res.status(500).json({ error: error.message || "Internal server error" });
    }
  });

  app.get("/api/business/config", (req, res) => {
    res.json({
      taxRegions: [
        { id: "default", name: "Default (15% VAT)", rate: 15 },
        { id: "zero", name: "Zero Rated (0%)", rate: 0 },
        { id: "exempt", name: "Exempt (0%)", rate: 0 },
        { id: "custom", name: "Custom (10%)", rate: 10 }
      ],
      plans: {
        Basic: { limitStores: 1, limitUsers: 2, price: 0 },
        Pro: { limitStores: 3, limitUsers: 10, price: 29 },
        "Nexus Pro": { limitStores: 10, limitUsers: 50, price: 99 },
        Enterprise: { limitStores: 99, limitUsers: 999, price: 299 }
      },
      supportedCurrencies: ["BDT", "USD", "EUR", "GBP", "INR"],
      lastUpdated: new Date().toISOString(),
      systemVersion: "2.1.0-prod",
      environment: process.env.NODE_ENV || "production"
    });
  });

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static("dist"));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
