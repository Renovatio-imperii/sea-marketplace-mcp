import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// Point this at your backend API that wraps Shopee, Lazada, and Decathlon APIs.
const BASE_URL = process.env.SHOP_API_BASE_URL ?? "http://localhost:3000";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function apiFetch(path: string, opts?: RequestInit) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts?.headers ?? {}) },
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: `Non-JSON response (${res.status}): ${text.slice(0, 200)}` };
  }
}

function ok(data: unknown): string {
  return JSON.stringify(data, null, 2);
}

function err(msg: string): never {
  throw new Error(msg);
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const TOOLS = [
  // ── Health ──────────────────────────────────────────────────────────────
  {
    name: "health",
    description:
      "Check that the backend API is reachable. Returns system status. Use this first to verify the MCP can communicate with your API before running other tools.",
    inputSchema: { type: "object", properties: {} },
  },

  // ── Listings ─────────────────────────────────────────────────────────────
  {
    name: "list_listings",
    description:
      "List marketplace listings across Shopee, Lazada, and Decathlon. Returns SKU, name, price, stock, and status. Optionally filter by platform, status, or search term.",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["shopee", "lazada", "decathlon"],
          description: "Filter by platform",
        },
        status: {
          type: "string",
          enum: ["active", "inactive"],
          description: "Filter by listing status",
        },
        q: {
          type: "string",
          description: "Search by name or SKU",
        },
      },
    },
  },
  {
    name: "sync_listings",
    description:
      "Trigger a sync of marketplace listings from Shopee, Lazada, and/or Decathlon. Updates local data from the platform APIs.",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["all", "shopee", "lazada", "decathlon"],
          description: "Which platform to sync. Defaults to all.",
        },
      },
    },
  },

  // ── Catalog ──────────────────────────────────────────────────────────────
  {
    name: "get_product",
    description:
      "Get a product's catalog record by SKU. Returns title, HTML description, and per-channel overrides (Shopee / Lazada / Decathlon).",
    inputSchema: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Product SKU" },
      },
      required: ["sku"],
    },
  },
  {
    name: "save_product",
    description:
      "Save product content to the catalog. Stores a master title/description and optional per-channel overrides. The description field should be HTML (used for Lazada; auto-stripped to plain text for Shopee and Decathlon).",
    inputSchema: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Product SKU" },
        title: { type: "string", description: "Master product title" },
        description: { type: "string", description: "HTML description (canonical)" },
        channels: {
          type: "object",
          description:
            "Per-channel overrides. Keys: shopee, lazada, decathlon. Each can have title and/or description.",
        },
      },
      required: ["sku"],
    },
  },
  {
    name: "push_catalog",
    description:
      "Push product title and description to all enabled marketplace channels. HTML is auto-stripped for Shopee and Decathlon. Per-channel overrides take priority over shared fields.",
    inputSchema: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Product SKU" },
        fields: {
          type: "object",
          description: "Shared fields to push: { title?, description? }",
        },
        channelOverrides: {
          type: "object",
          description:
            "Optional per-channel overrides: { shopee?: {title?, description?}, lazada?: {title?, description?, short_description?}, decathlon?: {title?, description?} }",
        },
      },
      required: ["sku", "fields"],
    },
  },

  // ── Pricing & Stock ───────────────────────────────────────────────────────
  {
    name: "update_price",
    description:
      "Update the price of a listing on Shopee, Lazada, or Decathlon. For Lazada provide sku_id (variant SKU ID). For Shopee and Decathlon provide item_id. Use list_listings first to find the correct IDs.",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["shopee", "lazada", "decathlon"],
        },
        item_id: {
          type: "string",
          description: "Item ID — required for Shopee and Decathlon",
        },
        sku_id: {
          type: "string",
          description: "SKU ID — required for Lazada (variant-level)",
        },
        price: {
          type: "number",
          description: "New price in the listing's local currency (SGD for Shopee/Lazada, MYR for Decathlon MY)",
        },
        model_id: {
          type: "string",
          description: "Model ID — optional, for Shopee variant-level update",
        },
      },
      required: ["platform", "price"],
    },
  },
  {
    name: "update_stock",
    description:
      "Update the stock quantity of a listing on Shopee, Lazada, or Decathlon. For Lazada provide sku_id (variant SKU ID). For Shopee and Decathlon provide item_id.",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["shopee", "lazada", "decathlon"],
        },
        item_id: {
          type: "string",
          description: "Item ID — required for Shopee and Decathlon",
        },
        sku_id: {
          type: "string",
          description: "SKU ID — required for Lazada (variant-level)",
        },
        stock: {
          type: "integer",
          minimum: 0,
          description: "New stock quantity",
        },
        model_id: {
          type: "string",
          description: "Model ID — optional, for Shopee variant-level update",
        },
      },
      required: ["platform", "stock"],
    },
  },

  // ── Inventory ─────────────────────────────────────────────────────────────
  {
    name: "get_inventory",
    description:
      "Get warehouse inventory — physical stock on hand, batch numbers, expiry dates, and cost prices. This is warehouse stock, NOT marketplace listing stock. Optionally filter by SKU or product name.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Filter by product name or SKU (case-insensitive substring)",
        },
        includeZero: {
          type: "boolean",
          description: "Include products with zero available quantity. Default: false.",
        },
      },
    },
  },

  // ── Tasks ─────────────────────────────────────────────────────────────────
  {
    name: "get_tasks",
    description: "Get the task list. Optionally filter by status.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["todo", "doing", "blocked", "done"],
          description: "Filter by status",
        },
      },
    },
  },
  {
    name: "create_task",
    description: "Create a new task to track operational work items.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Task title" },
        description: { type: "string", description: "Additional detail" },
        assignee: { type: "string", description: "Who the task is assigned to" },
        priority: {
          type: "string",
          enum: ["low", "medium", "high"],
          description: "Task priority. Default: medium.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "update_task",
    description:
      "Update an existing task — change status, reassign, or edit content. Use get_tasks first to find the task ID.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Task ID (from get_tasks)" },
        title: { type: "string" },
        description: { type: "string" },
        assignee: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        status: { type: "string", enum: ["todo", "doing", "blocked", "done"] },
      },
      required: ["taskId"],
    },
  },
];

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = new Server(
  { name: "sea-marketplace-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const a = (args ?? {}) as Record<string, unknown>;

  try {
    // ── Health ──────────────────────────────────────────────────────────────
    if (name === "health") {
      // TODO: implement — GET /api/health
      const data = await apiFetch("/api/health");
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Listings ─────────────────────────────────────────────────────────────
    if (name === "list_listings") {
      // TODO: implement — GET /api/listings/list?platform=&status=&q=
      const params = new URLSearchParams();
      if (a.platform) params.set("platform", String(a.platform));
      if (a.status) params.set("status", String(a.status));
      if (a.q) params.set("q", String(a.q));
      const data = await apiFetch(`/api/listings/list?${params}`);
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "sync_listings") {
      // TODO: implement — POST /api/listings/sync { platform }
      const platform = a.platform ?? "all";
      const data = await apiFetch("/api/listings/sync", {
        method: "POST",
        body: JSON.stringify({ platform }),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Catalog ──────────────────────────────────────────────────────────────
    if (name === "get_product") {
      if (!a.sku) err("sku is required");
      // TODO: implement — GET /api/products/get?sku=
      const data = await apiFetch(`/api/products/get?sku=${encodeURIComponent(String(a.sku))}`);
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "save_product") {
      if (!a.sku) err("sku is required");
      // TODO: implement — POST /api/products/save { sku, title?, description?, channels? }
      const body: Record<string, unknown> = { sku: a.sku };
      if (a.title !== undefined) body.title = a.title;
      if (a.description !== undefined) body.description = a.description;
      if (a.channels !== undefined) body.channels = a.channels;
      const data = await apiFetch("/api/products/save", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "push_catalog") {
      if (!a.sku) err("sku is required");
      if (!a.fields || typeof a.fields !== "object") err("fields is required");
      // TODO: implement — POST /api/listings/update-catalog { sku, fields, channelOverrides? }
      const body: Record<string, unknown> = { sku: a.sku, fields: a.fields };
      if (a.channelOverrides) body.channelOverrides = a.channelOverrides;
      const data = await apiFetch("/api/listings/update-catalog", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Pricing & Stock ───────────────────────────────────────────────────────
    if (name === "update_price") {
      if (!a.platform) err("platform is required");
      if (a.price === undefined) err("price is required");
      // TODO: implement — POST /api/listings/update-price { platform, item_id?, sku_id?, price, model_id? }
      const body: Record<string, unknown> = { platform: a.platform, price: Number(a.price) };
      if (a.item_id !== undefined) body.item_id = a.item_id;
      if (a.sku_id !== undefined) body.sku_id = a.sku_id;
      if (a.model_id !== undefined) body.model_id = a.model_id;
      const data = await apiFetch("/api/listings/update-price", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "update_stock") {
      if (!a.platform) err("platform is required");
      if (a.stock === undefined) err("stock is required");
      // TODO: implement — POST /api/listings/update-stock { platform, item_id?, sku_id?, stock, model_id? }
      const body: Record<string, unknown> = { platform: a.platform, stock: Number(a.stock) };
      if (a.item_id !== undefined) body.item_id = a.item_id;
      if (a.sku_id !== undefined) body.sku_id = a.sku_id;
      if (a.model_id !== undefined) body.model_id = a.model_id;
      const data = await apiFetch("/api/listings/update-stock", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Inventory ─────────────────────────────────────────────────────────────
    if (name === "get_inventory") {
      // TODO: implement — GET /api/inventory?q=&includeZero=
      const params = new URLSearchParams();
      if (a.q) params.set("q", String(a.q));
      if (a.includeZero !== undefined) params.set("includeZero", String(a.includeZero));
      const data = await apiFetch(`/api/inventory?${params}`);
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Tasks ─────────────────────────────────────────────────────────────────
    if (name === "get_tasks") {
      // TODO: implement — GET /api/tasks?status=
      const params = new URLSearchParams();
      if (a.status) params.set("status", String(a.status));
      const data = await apiFetch(`/api/tasks?${params}`);
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "create_task") {
      if (!a.title) err("title is required");
      // TODO: implement — POST /api/tasks { title, description?, assignee?, priority? }
      const body: Record<string, unknown> = { title: a.title };
      if (a.description !== undefined) body.description = a.description;
      if (a.assignee !== undefined) body.assignee = a.assignee;
      if (a.priority !== undefined) body.priority = a.priority;
      const data = await apiFetch("/api/tasks", {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    if (name === "update_task") {
      if (!a.taskId) err("taskId is required");
      // TODO: implement — PATCH /api/tasks { taskId, title?, description?, assignee?, priority?, status? }
      const body: Record<string, unknown> = { taskId: a.taskId };
      if (a.title !== undefined) body.title = a.title;
      if (a.description !== undefined) body.description = a.description;
      if (a.assignee !== undefined) body.assignee = a.assignee;
      if (a.priority !== undefined) body.priority = a.priority;
      if (a.status !== undefined) body.status = a.status;
      const data = await apiFetch("/api/tasks", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      return { content: [{ type: "text", text: ok(data) }] };
    }

    // ── Unknown ───────────────────────────────────────────────────────────────
    return {
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
      isError: true,
    };
  } catch (e) {
    return {
      content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }],
      isError: true,
    };
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const transport = new StdioServerTransport();
await server.connect(transport);
