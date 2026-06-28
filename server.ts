import express from "express";
import path from "path";
import dns from "dns";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

// Ensure modern node network resolution priority
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Set up standard express parsers
  app.use(express.json());

  // Safe lazy initializer for Gemini API client to prevent startup failure if key is unset
  let aiClient: GoogleGenAI | null = null;
  function getAiClient(): GoogleGenAI {
    if (!aiClient) {
      const key = process.env.GEMINI_API_KEY;
      if (!key) {
        throw new Error(
          "GEMINI_API_KEY is not defined in the application setting secrets. Please add it via Settings > Secrets in order to parse unstructured timeline notes into blueprints."
        );
      }
      aiClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return aiClient;
  }

  // 1. API routes FIRST
  app.post("/api/gemini/generate", async (req, res) => {
    try {
      const { taskText, currentDate } = req.body;
      if (!taskText || typeof taskText !== "string") {
        return res.status(400).json({ error: "No input timeline text provided." });
      }

      const client = getAiClient();
      const prompt = `Formulate a clean, highly structured crisis task blueprint based on the user's unstructured panic notes.
Current calculated reference date in the environment: ${currentDate || "2026-06-22"}.

User panic / input details:
"${taskText}"

Extract a professional actionable Title (in English), calculate or estimate a precise Deadline in YYYY-MM-DD format (if none is mentioned or inferred, default to tomorrow/next day in relative to reference date), and define exactly 3 to 6 logical sequential subtasks (in English) required to rescue client objectives.`;

      const modelsToTry = ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-flash-latest"];
      let lastError: any = null;
      let response: any = null;

      for (const modelName of modelsToTry) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            console.log(`Querying model: ${modelName} (Attempt ${attempt}/2)`);
            response = await client.models.generateContent({
              model: modelName,
              contents: prompt,
              config: {
                systemInstruction:
                  "You are an elite productivity crisis commander. You understand multiple languages, sloppy descriptions, emergency panic phrasing, tasks lists with mixed English and Hindi/Hinglish instructions (e.g. 'kal shaam tak assignment upload karna h', 'ppt ready kardo boss ke liye'). You automatically process and translate these inputs into highly structured, formal, and neat plans with premium-quality clear English titles and sequentially ordered milestone steps.",
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: {
                      type: Type.STRING,
                      description: "Action-oriented task title in English (e.g. 'Submit Mathematics Semester Assignment').",
                    },
                    deadline: {
                      type: Type.STRING,
                      description: "Inferred deadline date string strictly formatted as YYYY-MM-DD.",
                    },
                    subtasks: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.STRING,
                      },
                      description: "Array of 3 to 6 actionable subtask execution milestones in English.",
                    },
                  },
                  required: ["title", "deadline", "subtasks"],
                },
              },
            });
            break; // Success, exit retry loop
          } catch (err: any) {
            lastError = err;
            console.warn(`Attempt ${attempt} for model ${modelName} failed with error:`, err?.message || err);
            if (attempt < 2) {
              await new Promise((resolve) => setTimeout(resolve, 1000)); // wait 1s before retrying
            }
          }
        }
        if (response) {
          break; // Success, exit fallback loop
        }
      }

      if (!response) {
        throw lastError || new Error("Failed to generate content with all available models.");
      }

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No text returned from Gemini model.");
      }

      // Safe JSON parse from generated response
      const data = JSON.parse(responseText.trim());
      return res.json(data);
    } catch (err: any) {
      console.error("Gemini route handler error:", err);
      return res.status(500).json({
        error: err.message || "Something went wrong while executing Gemini AI generation.",
      });
    }
  });

  // 2. Vite middleware setup based on environment
  if (process.env.NODE_ENV !== "production") {
    console.log("Starting development mode with Vite hot middleware integration...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting production mode with static folder hosting...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Express server successfully running on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Critical error starting application server:", error);
  process.exit(1);
});
