---
name: sea-marketplace
description: Read and manage Shopee, Lazada, and Decathlon marketplace listings, inventory, catalog, pricing, stock, and tasks via HTTP API
user-invocable: false
---

# SEA Marketplace Skill

Use this skill when the user asks about marketplace listings, product catalog, warehouse inventory, pricing, stock quantities, or operational tasks across Shopee, Lazada, and Decathlon.

> **CRITICAL: NEVER write or edit data files directly.**
> All reads and writes must go through the HTTP API endpoints below.

---

## Constants

```
API: http://localhost:3000     (replace with your backend base URL)
```

---

## Health check

```bash
curl -s 'http://localhost:3000/api/health'
```

Use this first to confirm the backend is reachable before other operations.

---

## READ OPERATIONS

### List marketplace listings
```bash
# All active listings
curl -s 'http://localhost:3000/api/listings/list?status=active'

# Filter by platform
curl -s 'http://localhost:3000/api/listings/list?platform=shopee&status=active'
curl -s 'http://localhost:3000/api/listings/list?platform=lazada&status=active'
curl -s 'http://localhost:3000/api/listings/list?platform=decathlon&status=active'

# Search by SKU or name
curl -s 'http://localhost:3000/api/listings/list?q=SKU123'
```

Response fields per listing: `platform`, `sku`, `name`, `price`, `stock`, `status`, `itemId`, `skuId` (Lazada), `currency`

### Get product catalog record
```bash
# Single product
curl -s 'http://localhost:3000/api/products/get?sku=SKU123'

# All products
curl -s 'http://localhost:3000/api/products/get'
```

Response: `{ ok, record: { sku, title, description, channels: { shopee, lazada, decathlon } } }`

### Get warehouse inventory
```bash
# All in-stock products
curl -s 'http://localhost:3000/api/inventory'

# Filter by SKU or name
curl -s 'http://localhost:3000/api/inventory?q=creatine'

# Include zero-stock items
curl -s 'http://localhost:3000/api/inventory?includeZero=true'
```

Response: `{ count, items[].{ sku, name, batchNumber, expiredDate, availableQty, costPrice } }`

### Get tasks
```bash
# All tasks
curl -s 'http://localhost:3000/api/tasks'

# Filter by status
curl -s 'http://localhost:3000/api/tasks?status=todo'
curl -s 'http://localhost:3000/api/tasks?status=blocked'
```

Status values: `todo` / `doing` / `blocked` / `done`

---

## WRITE OPERATIONS

### Update warehouse inventory → cascades to ALL platforms automatically

**Model: gross_qty − reserved_qty = available_qty (what platforms show)**

```bash
curl -s -X POST 'http://localhost:3000/api/inventory/update' \
  -H 'Content-Type: application/json' \
  -d '{
    "sku": "SKU123",
    "available_qty": 61,
    "reserved_qty": 1
  }'
```

- `available_qty` — net quantity after reservation; pushed to all platforms as-is
- `reserved_qty` — buffer held back (optional)
- `batch_number` — required only if SKU has multiple lots with distinct batch numbers

Response: `{ ok, sku, available_qty, reserved_qty, stock_pushed_to_platforms, platforms: [{ platform, itemId, stock, ok, error? }] }`

### Update price on a single platform

Get `itemId` / `skuId` from the listings read first.

```bash
# Shopee or Decathlon — use item_id
curl -s -X POST 'http://localhost:3000/api/listings/update-price' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "shopee", "item_id": "12345678", "price": 29.90 }'

# Lazada — use sku_id (variant-level)
curl -s -X POST 'http://localhost:3000/api/listings/update-price' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "lazada", "sku_id": "SKU-ABC123", "price": 29.90 }'

# Decathlon — use item_id (the SKU string)
curl -s -X POST 'http://localhost:3000/api/listings/update-price' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "decathlon", "item_id": "SKU123", "price": 89.90 }'
```

### Update stock on a single platform listing

Use this only to correct a specific platform listing independently.
For warehouse-driven adjustments, use `inventory/update` above.

```bash
curl -s -X POST 'http://localhost:3000/api/listings/update-stock' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "lazada", "sku_id": "SKU-ABC123", "stock": 50 }'
```

### Sync listings from platforms

```bash
# All platforms
curl -s -X POST 'http://localhost:3000/api/listings/sync' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "all" }'

# Single platform
curl -s -X POST 'http://localhost:3000/api/listings/sync' \
  -H 'Content-Type: application/json' \
  -d '{ "platform": "lazada" }'
```

### Save product catalog content
```bash
curl -s -X POST 'http://localhost:3000/api/products/save' \
  -H 'Content-Type: application/json' \
  -d '{
    "sku": "SKU123",
    "title": "Product title",
    "description": "<p>HTML description for Lazada</p>",
    "channels": {
      "shopee": { "description": "Plain text for Shopee" },
      "lazada": { "short_description": "Lazada summary" },
      "decathlon": { "description": "Plain text for Decathlon" }
    }
  }'
```

### Push catalog content to all channels
```bash
curl -s -X POST 'http://localhost:3000/api/listings/update-catalog' \
  -H 'Content-Type: application/json' \
  -d '{
    "sku": "SKU123",
    "fields": { "title": "Shared title", "description": "<p>HTML</p>" },
    "channelOverrides": {
      "lazada": { "short_description": "Lazada-specific short desc" },
      "decathlon": { "description": "Decathlon plain text" }
    }
  }'
```

Response: `{ ok, results: [{ channelId, ok, fields: { title: { ok, status, error? } } }] }`
Status values: `synced` / `pending_approval` / `not_supported` / `error`

### Create a task
```bash
curl -s -X POST 'http://localhost:3000/api/tasks' \
  -H 'Content-Type: application/json' \
  -d '{ "title": "Reorder SKU123", "priority": "high", "assignee": "Name" }'
```

Priority values: `low` / `medium` / `high`

### Update a task
```bash
curl -s -X PATCH 'http://localhost:3000/api/tasks' \
  -H 'Content-Type: application/json' \
  -d '{ "taskId": "TASK-ID", "status": "done" }'
```

---

## Reply format

- Health: "Backend healthy." or "Backend unreachable: [error]."
- Listings: "[N] active listings — Shopee: [N], Lazada: [N], Decathlon: [N]. [N OOS / N low stock if any]."
- Inventory (all): "[N] products in stock."
- Inventory (by name): "[product name] — [N] units available."
- Inventory update: "Updated [sku]: [available_qty] available, [reserved_qty] reserved. Pushed to [platforms list] — [per-platform ok/error]."
- Price update: "Updated [sku] price to [price] on [platform]."
- Push result: "Pushed [sku] to [channels]. [status per channel]."
- Task created: "Task created: [title] ([priority])."
- Task updated: "Task [id] updated to [status]."
- Error: "Couldn't reach marketplace API: [error]."
