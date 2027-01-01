/**
 * The help articles behind the Support Center: its chat, its quick topics, and the AI assistant,
 * which answers from these so it points people to the right screens.
 *
 * Keep each answer to the menu path and steps as they are in the app.
 */

export const KNOWLEDGE_BASE = [
  {
    keywords: ["add product", "new product", "create product", "product list"],
    question: "How do I add a new product?",
    answer: "Go to **Manage** → **Product List** for a Warehouse product, or **Hotel** → **Hotel Products** for a Hotel one.\n1. Click **Add Product**; it starts at the location of the list you opened it from.\n2. Enter the product name, category, cost price, and sale price (inc. tax).\n3. Add barcode, stock controls, expiry date, images, or vendor details if needed.\n4. Turn on **stock managed** if the system should track inventory.\n5. Click **Save**.\n\nUse pack or child-product setup when you want to sell both units and bundles.",
  },
  {
    keywords: ["stock", "inventory level", "low stock", "out of stock", "stock management", "restock"],
    question: "How do I manage stock levels?",
    answer: "Go to **Stock** → **Stock Management** to review on-hand stock by product and location.\n1. Use **Stock Movement** for **Restock**, **Transfer**, or **Return** actions.\n2. Set **min/max stock** on products so low levels are easier to spot.\n3. Review **Expiration Report** for stock nearing expiry.\n4. Use **Stock Take** when physical counts do not match expected quantities.\n\nIf numbers look wrong, check recent stock movements and stock takes before editing product records directly.",
  },
  {
    keywords: ["stock movement", "transfer", "restock", "return", "move stock"],
    question: "How do stock movements work?",
    answer: "Stock movements track all inventory changes. Go to **Stock** → **Stock Movement** to create one. There are three types: **Restock** (brings stock in from a vendor to a location), **Transfer** (moves stock between your locations), and **Return** (sends stock back to a vendor). Each movement requires a source, destination, products, and quantities. Movements automatically update stock levels at the relevant locations.",
  },
  {
    keywords: ["stock by location", "separate stock", "hotel stock", "warehouse stock", "own stock", "shared stock", "stock of each location"],
    question: "How does each location keep its own stock?",
    answer: "Go to **Stock** → **Stock by Location**. Until an admin turns it on, the Warehouse and the Hotel share one stock figure for each product.\n\nBefore turning it on, install the latest version on every till and apply or cancel any stock take that is still open. The page lists what each location will start with.\n\nOnce it is on:\n1. A sale at the **Hotel** till takes stock from the Hotel only, and a sale at the **Warehouse** from the Warehouse only. Website shop orders and the bakery use the Warehouse.\n2. Do a stock take at the Hotel and apply it. Until then, products both locations sell show 0 there, but the till can still sell them.\n3. A stock take changes only the location it is for.\n\n**Stock by Location** then shows what each one has, and **Below zero** lists products that need a count or a delivery recorded.",
  },
  {
    keywords: ["stock for the hotel", "hotel delivery", "load hotel stock", "buy for hotel", "hotel purchase", "send to hotel", "take from warehouse", "move to hotel"],
    question: "How do I add stock that was bought for the Hotel?",
    answer: "Go to **Stock** → **Stock Movement** and add a movement.\n- **Bought for the Hotel**: From **Vendor**, To **Hotel**, reason **Restock**. A purchase order is received the same way: choose **Hotel** as the location it goes to.\n- **Taken from the Warehouse**: From **Warehouse**, To **Hotel**, reason **Transfer**. This includes bread from the bakery.\n- **Damaged or used up at the Hotel**: From **Hotel**, reason **Operational Loss**.\n\nIf the Hotel doesn't sell a product yet, keep **Also put … on the Hotel product list** ticked, so the Hotel till can sell it.",
  },
  {
    keywords: ["hotel price", "different price", "price at the hotel", "hotel charges", "two prices", "price by location"],
    question: "How do I set a different price for the Hotel?",
    answer: "Open the product from **Hotel** → **Hotel Products** and fill in **Hotel Price**, or click **Edit** on its row in the list. The Hotel till and the hotel website charge it; the Warehouse and the shop website keep the sale price.\n- Leave it empty when the Hotel charges the same.\n- The box shows for products sold at the Hotel and somewhere else. A product only the Hotel sells just uses its sale price.\n- For a pack, **Child Hotel Price** is what the Hotel charges for one. Left empty, it is that single's share of the pack's Hotel price.\n\nRooms have one price, set in **Hotel** → **Rooms**.",
  },
  {
    keywords: ["stock take", "count", "physical count", "inventory count", "cycle count"],
    question: "How do I perform a stock take?",
    answer: "Go to **Stock** → **Stock Take**. Let the tills finish syncing their sales before you count.\n1. Click **New Stock Take**, choose the staff member and the location, then **Start Stock Take**.\n2. Click **Create List** for every product kept at that location. You can narrow it by vendor or category, or add products one at a time from search.\n3. Type what is on the shelf, or click **Count on a phone** so staff can scan and count. Then click **Save**.\n4. Click **Review Stocktake**, check the discrepancies and give a reason for them.\n5. An admin clicks **Complete Stocktake**. After it is approved, **Apply Adjustments** changes the stock.\n\nCount and enter only what is at that location. The one exception: a product marked **Also at** another location must be counted in both places, and the total entered. Those marks stop once **Stock** → **Stock by Location** is turned on.",
  },
  {
    keywords: ["count with phone", "mobile stock take", "phone stock take", "stock take phone", "scan stock take", "qr code", "count on a phone"],
    question: "How do I count stock with a phone?",
    answer: "Open the stock take from **Stock** → **Stock Take** and click **Count on a phone**.\n1. Point the phone's camera at the code, or send the link to the staff.\n2. The staff member chooses their name and enters their till **PIN**. Only staff who work at that location, and admins, can sign in.\n3. They scan a barcode or pick a product from the list, enter what they counted, and save. Several people can count at the same time.\n4. If the network drops, counts are kept on the phone and sent when it is back. Keep the page open until it says everything is saved.\n5. **Send to manager** closes the count for review. If only part is counted, just that part is sent and the rest stays open.\n\nStaff do not see the system's figures while counting; admins do. Counts made on phones appear on the computer by themselves.",
  },
  {
    keywords: ["expense", "add expense", "record expense", "expense entry", "track expenses"],
    question: "How do I record an expense?",
    answer: "Go to **Expenses** → **Expenses Entry**. Fill in the expense title, amount, select a category (or create new ones), choose the location, and optionally assign a staff member. You can add notes for reference. Click **Add Expense** to save. View all expense summaries in **Expenses Analysis** which shows breakdowns by category, location, and time period with charts.",
  },
  {
    keywords: ["vendor", "supplier", "add vendor", "manage vendor", "vendor management"],
    question: "How do I manage vendors?",
    answer: "Go to **Manage** → **Procurement** → **Vendors**.\n1. Click **Add Vendor** to save supplier details such as company name, contact, phone, email, address, and bank information.\n2. Link the products the vendor supplies, including cost and pack details where relevant.\n3. Use **Place Order** from the vendor card to create a purchase order.\n4. Track payment and receiving status later in **Payment Tracker**.\n\nKeeping vendor-product links accurate improves procurement speed and receiving accuracy.",
  },
  {
    keywords: ["purchase order", "payment tracker", "vendor payment", "pay vendor"],
    question: "How does the Vendor Payment Tracker work?",
    answer: "Go to **Manage** → **Procurement** → **Payment Tracker**. This page tracks all vendor purchase orders and their payment status (**Not Paid**, **Partly Paid**, **Paid**, **Credit**). Use the **Quick Entry** button for fast payment recording. The dashboard shows overdue orders, outstanding balances, credit orders, and total paid amounts. You can filter by vendor, time period, and status. Click **Edit** on any row to update payment amounts directly.",
  },
  {
    keywords: ["report", "sales report", "analytics", "reporting", "sales data"],
    question: "How do I view sales reports?",
    answer: "Go to **Reporting** in the sidebar.\n1. Open **Sales Report** for the main overview.\n2. Use **Time Intervals** and **Time Comparisons** for trend analysis.\n3. Use **Sales by Product**, **Employees**, **Locations**, and **Categories** for focused breakdowns.\n4. Open **Completed Transactions** when you need transaction-level review, edits, voids, or refunds.\n\nApply the same date range and location filters before comparing pages so the numbers line up.",
  },
  {
    keywords: ["sales report calculation", "net sales", "discount", "refund", "sales total", "report totals", "sales mismatch"],
    question: "Why do sales report totals differ from discounts or refunds?",
    answer: "Sales reports use the transaction's final paid total for completed sales. Discounts are shown separately for visibility and are not subtracted again from the paid total. Refunded transactions are counted in refund metrics instead of normal completed-sale totals.\n\nWhen comparing reports:\n1. Use the same date range, location, device, and staff filters.\n2. Check **Completed Transactions** if a single sale looks unusual.\n3. Remember that product and category reports allocate the final transaction total across sold items, so discounts are shared across the items in that sale.\n4. Voided or held transactions should not increase completed-sales totals.",
  },
  {
    keywords: ["staff", "employee", "add staff", "onboarding", "staff management"],
    question: "How do I add and manage staff?",
    answer: "Go to **Manage** → **Staff** → **Staff Page**. Click **Add New Staff** to create a member with their name, 4-digit PIN, role, location, salary, and bank details. The till shows staff only at the location chosen here; choose **All locations** for someone who works at more than one. Admins show everywhere. After creation, you'll see options to **Copy Onboarding Link** or **Send Onboarding Link** via email. The onboarding form collects personal details (DOB, address, state of origin, next of kin) and guarantor information. View completed profiles by clicking **View Profile** on any staff card.",
  },
  {
    keywords: ["staff role", "role", "permissions", "staff roles"],
    question: "How do staff roles work?",
    answer: "Go to **Manage** → **Staff** → **Staff Roles** to define custom POS roles. For admin system access, go to **Setup** → **Users** to create users with specific roles: **Admin** (full access), **Sub-Admin** (custom permissions), **Inventory** (manage & stock), **Account** (expenses & reporting), **Manager**, **Staff**, or **Viewer**. Each role can have granular submenu-level permissions — you can control exactly which pages each user can see.",
  },
  {
    keywords: ["transaction", "refund", "void", "edit transaction", "completed transaction"],
    question: "How do I edit or refund a transaction?",
    answer: "Go to **Reporting** → **Completed Transactions**. Find the transaction using search or filters. Expand it to see details. Use the action buttons to **Edit** (modify items/prices), **Void** (cancel entirely), or **Refund** (return payment). All actions require a reason and may need manager approval depending on your role. Voided and refunded transactions are tracked separately in reports.",
  },
  {
    keywords: ["find transaction", "transaction search", "receipt lookup", "completed transactions", "customer transaction", "transaction history"],
    question: "How do I find a completed transaction quickly?",
    answer: "Go to **Reporting** → **Completed Transactions** and use the filters before opening rows.\n1. Search by receipt, customer, product, staff, tender, or location when available.\n2. Narrow the date range first if the list is long.\n3. Expand the matching transaction to review items, tenders, totals, staff, and location.\n4. Use edit, void, or refund only when the transaction really needs correction.\n\nFor EOD or sales-report checks, keep the same date and location filters across pages.",
  },
  {
    keywords: ["location", "add location", "store location", "multi-location"],
    question: "How do I manage store locations?",
    answer: "Navigate to **Setup** → **Company Details**. Here you can add, edit, or remove locations for your business. Each location has a name and can be assigned to staff members, tenders, and stock. Locations are used throughout the system for filtering sales, tracking stock levels, and assigning expenses. Go to **Setup** → **Location Tenders** to configure payment methods available at each location.",
  },
  {
    keywords: ["location items", "assign product location", "product not showing", "missing product till", "visible location", "pos product missing"],
    question: "Why is a product missing from a location or Till?",
    answer: "A product can be active in the admin app but still not appear where staff expect it. Check these items first:\n1. Confirm the product is not archived.\n2. Confirm it is assigned to the correct location in **Setup** → **Location Items** or the product's location settings.\n3. Confirm the product category is correct and not a non-sale/room category.\n4. Confirm the barcode or product name is saved correctly.\n5. Refresh the Till after changes.\n\nLocation assignment controls visibility. Physical stock quantity is still controlled by stock movements and sales.",
  },
  {
    keywords: ["assign location items", "setup location items", "product visibility", "location product setup", "location assignment"],
    question: "How do I assign products to a location?",
    answer: "Use **Setup** → **Location Items** when you need to control which products are available at each branch or selling point. Select the location, choose the products that should be visible there, and save.\n\nAfter assigning products, use **Stock** → **Stock Movement** if you also need to move physical stock into that location. Visibility and stock quantity are related, but they are not the same thing.",
  },
  {
    keywords: ["asset", "equipment", "maintenance", "asset management"],
    question: "How do I track assets and maintenance?",
    answer: "Go to **Setup** → **Assets** to add and manage business equipment and assets. Each asset can have custom properties, purchase date, cost, and condition status. You can schedule maintenance tasks and track disposal. Maintenance costs can be linked to specific assets through the **Expenses** page by selecting the asset category when recording an expense.",
  },
  {
    keywords: ["promotion", "discount", "promo", "sale", "deal"],
    question: "How do I set up promotions?",
    answer: "Navigate to **Manage** → **Promotions**. Create promotions with: discount type (**Percentage** or **Fixed** amount), discount direction (**Discount** to reduce price or **Increment** to increase), date ranges (or set as **Indefinite** for ongoing promos), and assign to specific products. The promo price is calculated automatically. Customer-specific promotions can be created in **Manage** → **Customer Promotions** for targeted deals.",
  },
  {
    keywords: ["password", "login", "access", "permission", "user", "pin"],
    question: "How do I manage user access and permissions?",
    answer: "Go to **Setup** → **Users** to manage admin-app access.\n1. Create or edit the user.\n2. Assign a role such as **Admin**, **Sub-Admin**, **Manager**, **Staff**, or **Viewer**.\n3. Adjust page-level permissions for the exact modules the user should access.\n4. Save and have the user refresh or sign in again if the menu does not update immediately.\n\nThis is separate from POS staff access in **Manage** → **Staff**.",
  },
  {
    keywords: ["verify email", "admin email", "email verification", "setup email", "login email", "admin verification"],
    question: "How do I verify or update the admin email?",
    answer: "Go to **Setup** → **Verify Admin Email** when admin email verification is required. Use the active business email address, complete the verification flow, and sign in again if access or menus do not refresh immediately.\n\nIf verification emails do not arrive, check spelling, spam folders, email provider blocking, and whether the app's email settings are configured correctly.",
  },
  {
    keywords: ["till", "pos", "point of sale", "checkout", "register"],
    question: "How do I access the Point of Sale (Till)?",
    answer: "Click **Till** in the sidebar to open the POS application in a new tab. The POS system allows you to: ring up sales, search products by name or barcode, apply discounts, handle split payments across multiple tender types, hold transactions for later, and process customer-specific promotions. POS staff access is managed separately in **Manage** → **Staff** with POS-specific permissions.",
  },
  {
    keywords: ["tax", "tax report", "tax analysis", "vat", "tax calculator"],
    question: "How do I view tax reports?",
    answer: "Go to **Expenses** → **Tax Analysis** for a comprehensive business tax summary showing your sales tax collected, expense deductions, and net tax obligations. Use **Personal Tax Calculator** under Expenses for individual income tax calculations with Nigerian tax brackets. Products can have individual tax rates set during creation, and these are automatically applied during POS sales and reflected in tax reports.",
  },
  {
    keywords: ["expense analysis", "expense report", "spending", "expense category", "expense location", "cost analysis"],
    question: "How do I review expense analysis?",
    answer: "Go to **Expenses** → **Expenses Analysis** to review spending by category, location, staff, and time period. Use filters before comparing totals. If a cost appears in the wrong place, open **Expenses** → **Expenses Entry** and check the expense date, category, amount, location, staff, and notes.\n\nConsistent categories make tax and accounting reports easier to verify later.",
  },
  {
    keywords: ["eod", "end of day", "close day", "daily report", "reconciliation"],
    question: "How does End of Day (EOD) work?",
    answer: "Navigate to **Reporting** → **End of Day Reports**.\n1. Open the location and day you want to review.\n2. Check tender totals, transaction count, and expected closing balance.\n3. Compare the expected amount against the actual cash or till figure.\n4. Review variance and notes before escalating discrepancies.\n\nThe admin app is strongest for reviewing and analysing EOD data. If your team needs a full guided cashier close-out flow, raise it with support or your system administrator.",
  },
  {
    keywords: ["eod variance", "till variance", "balanced till", "reconciled till", "expected balance", "physical count", "tender mismatch"],
    question: "How do I investigate an End of Day variance?",
    answer: "Open **Reporting** → **End of Day Reports**, expand the report row, and compare the key figures.\n1. **Expected Balance** should be opening balance plus completed sales for the till period.\n2. **Physical Count** should be what was actually counted at close.\n3. **Variance** is physical count minus expected balance.\n4. Tender breakdown helps identify whether cash, card, transfer, or POS entries caused the mismatch.\n\nIf physical count and expected balance are equal, the report should be reconciled. If they differ, check completed, voided, refunded, held, and offline-synced transactions for that location and time window.",
  },
  {
    keywords: ["held", "hold transaction", "pending", "saved transaction"],
    question: "What are held transactions?",
    answer: "Held transactions are sales started on the POS/Till that haven't been completed yet — for example, when a customer is still shopping or needs to come back later. They are **NOT** counted in your sales totals or reports. You can find and resume them from the Till system. Multiple transactions can be held simultaneously, and each is tagged with the staff member who created it.",
  },
  {
    keywords: ["category", "product category", "categories", "organize"],
    question: "How do I manage product categories?",
    answer: "Go to **Manage** → **Categories** to create and edit product categories. Categories help organize your products for easier browsing in the POS and better reporting. You can create hierarchical categories (parent/child). Special categories like **Room** automatically set products as non-stock-managed. Categories are used in reporting for sales-by-category analysis.",
  },
  {
    keywords: ["customer", "customer management", "loyalty", "customer promotions"],
    question: "How do I manage customers?",
    answer: "Navigate to **Manage** → **Customers** to add and manage your customer database. Store customer details like name, phone, email, and address. **Location** on a customer says which tills show them: one location only, or all of them. A customer added on a till belongs to that till's location. Customers can be linked to transactions for purchase history tracking. Use **Manage** → **Customer Promotions** to create personalized promotions targeted at specific customers or customer groups.",
  },
  {
    keywords: ["campaign", "marketing", "email campaign"],
    question: "How do campaigns work?",
    answer: "Go to **Manage** → **Campaigns** to create marketing campaigns. Campaigns let you send promotional messages to your customer base. You can target specific customer segments, set campaign dates, and track engagement. Campaigns integrate with your customer database and promotion system for targeted marketing.",
  },
  {
    keywords: ["receipt", "print receipt", "receipt setup"],
    question: "How do I customize receipts?",
    answer: "Go to **Setup** → **Receipts** to configure your receipt template. You can customize the header (business name, address, phone), footer message, and choose what information to display (tax breakdown, staff name, location, etc.). Receipt settings apply to all POS transactions. Receipts can be printed or shared digitally from the Till system.",
  },
  {
    keywords: ["theme", "color theme", "branding", "app color", "setup theme", "appearance"],
    question: "How do I update the app theme or colors?",
    answer: "Go to **Setup** → **Color Theme** to manage the admin app's appearance. Choose colors that keep buttons, text, and status labels readable. After saving, refresh the page if a screen still shows the previous colors.\n\nUse theme changes carefully during working hours so staff do not confuse old and new status colors.",
  },
  {
    keywords: ["tender", "payment method", "pos tender", "cash", "card", "mobile money"],
    question: "How do I set up payment methods (tenders)?",
    answer: "Go to **Setup** → **POS Tenders** to create payment methods like Cash, Card, Mobile Money, Transfer, etc. Each tender can be toggled active/inactive. Use **Setup** → **Location Tenders** to configure which tenders are available at specific locations. Customers can split payments across multiple tender types during checkout at the POS.",
  },
  {
    keywords: ["order", "online order", "manage order", "order status"],
    question: "How do I manage orders?",
    answer: "Go to **Manage** → **Orders** to view and manage all orders. Orders can be filtered by status (Pending, Processing, Completed, Cancelled). Each order shows customer details, products, quantities, and total amount. You can update order status, add notes, and track fulfillment. Orders from the POS Till and online channels appear here.",
  },
  {
    keywords: ["archive", "archived product", "delete product", "remove product"],
    question: "How do I archive or restore products?",
    answer: "Instead of deleting products (which would destroy sales history), you can archive them. Go to **Manage** → **Product List**, find the product, and click **Archive**. Provide a reason for archiving. Archived products are moved to **Manage** → **Archived Products** where they can be viewed, restored, or permanently managed. Archived products don't appear in POS searches.",
  },
  {
    keywords: ["product pagination", "product page", "advanced edit", "cancel product edit", "highlight product", "return to product list"],
    question: "Why does a product stay highlighted after I cancel Advanced edit?",
    answer: "When you open **Advanced** from **Manage** → **Product List** and cancel, the product list returns to the page you were working on and highlights the last product you acted on. This makes it easier to continue editing or reviewing products without losing your place.\n\nUse the page controls and rows-per-page selector at the bottom of the product list when working through a long catalogue.",
  },
  {
    keywords: ["hero", "promo setup", "hero promo", "banner"],
    question: "What is Hero-Promo Setup?",
    answer: "Go to **Setup** → **Hero-Promo Setup** to configure promotional banners and featured content that displays on your customer-facing pages. You can upload hero images, set promotional text, link to specific products or categories, and control display timing. This is useful for highlighting seasonal sales, new arrivals, or special offers.",
  },
  {
    keywords: ["support", "ticket", "help", "issue", "support ticket"],
    question: "How do I create a support ticket?",
    answer: "Open the **Tickets** tab at the top of this page.\n1. Click **New Ticket**.\n2. Add a clear subject and full description.\n3. Choose the right category, priority, and location if the issue is branch-specific.\n4. Submit the ticket and monitor status from the same page.\n\nThe fastest tickets include the page you were on, what you expected, what actually happened, and the exact error or screenshot.",
  },
  {
    keywords: ["pack", "bundle", "pack product", "child product", "unit"],
    question: "How do pack/bundle products work?",
    answer: "When adding products to a vendor in **Manage** → **Vendors**, you can set a product as type **Pack** and specify the quantity per pack. When saved, the system automatically creates a **child product** with the name appended (e.g., 'Rice (Pack of 12)'). The child product's cost price is calculated as the unit cost × quantity per pack. You can then set the sale price manually in the **Product List**. This allows you to sell both individual units and packs.",
  },
  {
    keywords: ["stock location", "physical stock", "location stock", "moved to", "visible location"],
    question: "Why does Stock Management show stock by moved-to location?",
    answer: "**Stock Management** shows where stock physically sits. Once **Stock** → **Stock by Location** is turned on, that is the exact stock of each location; until then it is worked out from stock movements and sales. Product visibility locations only decide where a product can appear or be assigned; they are not the same as physical on-hand stock.\n\nUse **Stock Movement** to restock into a location, transfer between locations, return to vendor, or record operational loss. The Stock Management location filter should then reflect the movement destination and any sales from that location.",
  },
  {
    keywords: ["stock take pack", "stock take child", "count pack and each", "loose units", "parent child stock take", "partial pack count"],
    question: "How do I count pack and each products during stock take?",
    answer: "A product sold in packs and in units is one row on the **Stock Take**, with a box for **Packs** and one for **Units**.\n1. Enter the full packs on the shelf under **Packs**.\n2. Enter the loose ones under **Units**.\n3. Enter **0** where there are none. Until both are filled in, the product shows as **Half counted** and the stock take cannot be completed.\n\nThe system adds the two together using the product's quantity per pack, and shows one difference for both.",
  },
  {
    keywords: ["expiry", "expired", "expiration", "shelf life"],
    question: "How does expiry tracking work?",
    answer: "When adding or editing a product, you can set an **Expiry Date**. The system automatically marks products as expired when the date passes. View all products approaching or past expiry in **Stock** → **Expiration Report**. This report helps you identify products that need to be sold quickly, discounted, or removed from shelves. Expired flags update automatically on each page load.",
  },
  {
    keywords: ["fifo", "batch sold out", "sold out batch", "batch quantity", "expiration adjustment", "remaining batch quantity"],
    question: "Why is an expiring batch marked sold out?",
    answer: "The **Batch Expiration Report** tracks remaining batch quantity using FIFO logic. As sales and stock-out movements consume a product at a location, the oldest matching batch is depleted first. When a batch reaches zero remaining quantity, it is marked **Sold out** and the adjustment action is disabled because there is no remaining stock in that batch to adjust.\n\nIf the sold-out status looks wrong, review recent sales, transfers, returns, adjustments, and operational-loss movements for that product and location.",
  },
  {
    keywords: ["accounting", "profit and loss", "p&l", "balance sheet", "trial balance", "general ledger", "journal entry", "chart of accounts"],
    question: "How do accounting reports and journals work?",
    answer: "Use the **Accounting** section for formal financial records.\n1. Open **Reports** for **Profit & Loss**, **Balance Sheet**, and **Trial Balance**.\n2. Use **Journal Entries** to create manual entries, drafts, postings, and voids.\n3. Use **General Ledger** to inspect one account's running balance and history.\n4. Use **Chart of Accounts** to manage the account list.\n\nSales, expenses, refunds, and purchase-order payments feed accounting automatically. Owner capital, loans, depreciation, and corrections should still be entered manually.",
  },
  {
    keywords: ["sync accounting", "accounting sync", "stale report", "refresh accounting", "journal not updated"],
    question: "How does accounting sync work?",
    answer: "Accounting pages use a throttled background sync so they stay responsive.\n1. Open the accounting page you want to review.\n2. Check the last-sync time at the top.\n3. Click **Sync Accounting** if the data looks behind current sales, expenses, refunds, or purchase orders.\n4. Wait for the refresh message and then review the updated figures.\n\nUse manual sync before month-end checks, after bulk changes, or while investigating mismatches.",
  },
  {
    keywords: ["receive purchase order", "confirm received", "po receipt", "goods received", "restock from po"],
    question: "How do I receive a purchase order into stock?",
    answer: "Open **Manage** → **Procurement** → **Payment Tracker**.\n1. Locate the purchase order.\n2. Update payment details if needed.\n3. Use the receive or confirm-received action to mark the order as received.\n4. Verify the receiving status and stock update.\n\nThe receive step is what creates the stock movement and adds inventory. Recording payment alone does not increase stock.",
  },
  {
    keywords: ["stock movement type", "stock adjustment", "adjustment", "operational loss", "return to vendor", "transfer stock", "restock type"],
    question: "Which stock movement type should I use?",
    answer: "Choose the stock movement based on what physically happened.\n1. **Restock**: stock came into a location from a vendor or receiving process.\n2. **Transfer**: stock moved from one internal location to another.\n3. **Return**: stock left your business and went back to a vendor.\n4. **Adjustment**: stock needs a correction after review or approval.\n5. **Operational Loss**: stock was damaged, expired, wasted, stolen, or missing.\n\nUse clear notes so future stock and accounting reviews can understand the reason.",
  },
  {
    keywords: ["apply stock take", "stock take adjustment", "approve stock take", "zero uncounted", "remove uncounted", "stock take variance reason"],
    question: "What happens when I apply stock-take adjustments?",
    answer: "**Apply Adjustments** changes stock by the difference the count found. Sales and deliveries made since the count are kept, so a product that was 2 short when counted goes down by 2.\n\nBefore that:\n1. Everything on the list must be counted. **Zero Uncounted** sets what nobody counted to 0, and stock of those products becomes exactly 0. **Remove Uncounted** takes them off the list, and their stock does not change.\n2. An admin completes the stock take.\n3. An admin or manager approves it and applies the adjustments. People with the **Staff** role can count but not approve.\n\nAn admin can still correct a count afterwards with **Edit Counts**. If stock was already adjusted, it follows as soon as the correction is saved.",
  },
  {
    keywords: ["operational loss", "damaged stock", "waste", "expired stock", "missing stock", "write off"],
    question: "How do I record operational loss or damaged stock?",
    answer: "Use **Stock** → **Stock Movement** when stock leaves the business because of damage, waste, expiry, or unexplained loss.\n1. Choose the operational-loss style movement.\n2. Select the location.\n3. Add the affected products and quantities.\n4. Save with a clear reason or note.\n\nThis keeps stock realistic and helps reporting separate shrinkage or wastage from normal sales.",
  },
  {
    keywords: ["split payment", "split tender", "multiple payment methods", "cash and card", "pay partly cash partly transfer"],
    question: "How do split payments work at the Till?",
    answer: "At the **Till**, one sale can be completed with more than one tender type.\n1. Confirm the needed tenders are active in **Setup** → **POS Tenders**.\n2. Confirm the location has those tenders assigned in **Setup** → **Location Tenders**.\n3. During checkout, enter amounts against each tender until the full balance is covered.\n4. Complete the sale and review the tender breakdown in reporting if needed.\n\nThis is useful for cash-plus-transfer, card-plus-cash, or other split-payment scenarios.",
  },
  {
    keywords: ["order location", "fulfilment location", "fulfillment location", "assign order location", "online order location"],
    question: "How do order fulfilment locations work?",
    answer: "Go to **Manage** → **Orders** and open the order details to assign or clear a fulfilment location. This is useful for routing online or central orders to the branch that should handle them. The chosen location improves management visibility and reporting context, especially after delivery. If a delivered order's location changes later, the system keeps the transaction location in sync for reporting purposes.",
  },
  {
    keywords: ["offline", "internet down", "queued transaction", "offline pos", "sync later"],
    question: "What happens if the Till goes offline?",
    answer: "The system supports offline POS queueing, so temporary internet loss should not mean lost sales. Transactions created while offline can be held locally and synced when the connection returns. If staff believe a sale may have been queued, avoid ringing it twice immediately. First confirm whether the transaction appears as held, completed, or synced after connectivity is restored, then escalate to support if the count still looks wrong.",
  },
  {
    keywords: ["hotel", "reservation", "room booking", "guest", "hotel reservations", "book a room", "walk in"],
    question: "How do hotel reservations work?",
    answer: "Go to **Hotel** → **Hotel Reservations**. Room stays and lounge tables booked on the hotel website arrive there as requests.\n1. Use **New reservation** for a guest who calls or comes to the desk. Pick the room and dates; the price is the room's rate for each night. The app refuses a room that is already booked for those nights.\n2. Change a reservation's status with **Save status**: confirmed, cancelled or completed. A guest with an email address is emailed when it changes.\n3. Marking a stay **completed** records its total as a hotel sale and frees the room.\n\nThe **Hotel** → **Overview** page shows today's arrivals and departures and the requests waiting for an answer.",
  },
  {
    keywords: ["check in", "check out", "room status", "occupied", "free room", "rooms", "room board"],
    question: "How do I check guests in and out of rooms?",
    answer: "Go to **Hotel** → **Rooms**. Each room shows whether it is free, reserved or occupied, who is in it and who is coming next.\n1. **Check in** a free room: pick the guest's confirmed reservation, or enter a walk-in guest's name and check-out date.\n2. **Guest has arrived** turns a reserved room into an occupied one.\n3. **Check out** frees the room. A guest who still has a balance can't be checked out until it is taken at the till, or recorded here as paid. An admin can let them leave without paying it, with a reason.\n\nGuests leave by 12 noon on their last day. An admin can change that time with **Check-out time** on the same page, or in RESERVATIONS on the Hotel till.",
  },
  {
    keywords: ["part payment", "partly pay", "deposit", "balance", "room balance", "extend stay", "extra nights", "stay longer"],
    question: "How do part payments and longer stays work for rooms?",
    answer: "These are done on the Hotel till.\n- **Part payment**: when letting a room, choose **Pay part now** and enter the amount. The room then shows what the guest still owes. Tap the room and **Take payment** for the rest, all at once or in more parts.\n- **Balance**: a guest can't be checked out while they owe something, unless a manager allows it and says why.\n- **Extend stay**: tap the guest's room, choose the extra nights, then take the payment or leave it as a balance. The till refuses nights another guest has booked.\n\n**Hotel** → **Rooms** shows each guest's balance too.",
  },
  {
    keywords: ["flat", "whole flat", "apartment", "rooms in a flat", "flat rooms"],
    question: "How do I set up a flat with several rooms?",
    answer: "Go to **Hotel** → **Rooms** and add the single rooms first, each with its own price. Then press **Add room or flat**, enter the flat's name and its price for one night, tick **This is a whole flat with rooms inside it**, and choose its rooms.\n- A guest who takes the flat takes every room in it.\n- While nobody has the whole flat, its rooms can be let one by one. Once one is taken, the flat can't be let whole until that guest leaves.\n\nIn the hotel report, a night in a whole flat counts as a night in each of its rooms, and its sales are on the flat's own line.",
  },
  {
    keywords: ["add room", "new room", "edit room", "room price", "room picture", "room photo", "room name", "room details"],
    question: "How do I add a room, or change its price, name or pictures?",
    answer: "Go to **Hotel** → **Rooms**. This needs an admin, or the Hotel Products permission.\n- **Add room or flat** adds one: enter its name and the price for one night. Pictures, a description, how many it sleeps, its bed and other details are optional and show on the hotel website.\n- **Edit** on a room changes any of these. The first picture is the main one; press a star to choose another.\n\nReservations already made keep the price they were made at. If you rename a room, reservations still to come show the new name. To stop using a room, archive it in **Hotel** → **Hotel Products**.",
  },
  {
    keywords: ["hotel product", "hotel inventory", "hotel stock"],
    question: "Where are the hotel's products and rooms?",
    answer: "Go to **Hotel** → **Hotel Products**. It lists everything sold at the Hotel: rooms, food, drinks and supplies. **Manage** → **Product List** lists the Warehouse's. A product sold at both shows on both.\n\nRooms are easier to add and change in **Hotel** → **Rooms**. Products with no location are on neither list: each list says how many there are, and **Show them** lets you give them one.",
  },
  {
    keywords: ["hotel report", "occupancy", "room nights", "hotel sales", "average rate"],
    question: "How do I read the hotel report?",
    answer: "Go to **Hotel** → **Hotel Report** and pick the days.\n- **Rooms** are room sales: stays paid at a till and completed reservations.\n- **Food, drinks and other** are the other sales made at the Hotel.\n- **Rooms filled** is the room nights sold out of all the room nights there were.\n- **Average a night** is room sales divided by nights sold.\n- **Sales over time** sets these days beside the same number of days before, or beside a year earlier for the last 12 months. Choose hours, days, weeks or months, or **Rooms and other** to see what was sold.\n\nThe same graph is on the Hotel overview, on Rooms (room sales only) and on the home dashboard's Hotel card, which can also show a longer period of its own.",
  },
  {
    keywords: ["bakery", "baking batch", "bake", "bread", "pastry"],
    question: "How does the bakery work?",
    answer: "Go to **Bakery** in the menu. The bakery works from the Warehouse and uses products in the **Pastry** category.\n1. Save each **Baking batch**: the bread goes straight into Warehouse stock. Only an admin can edit a batch.\n2. The Warehouse till's **BAKERY** tab sends bread out in batches to staff switched on for bakery sales, or to wholesale customers, only from the baking batches recorded here. Batches are valued at cost.\n3. When a batch comes back, what was not returned counts as sold.\n4. Report damaged or stale bread under **Losses**; an admin approves each loss.\n\n**Bakery** → **Report** shows baked, sold, returned and lost bread by day, product and sales person.",
  },
  {
    keywords: ["bakery staff", "bakery sales person", "driver", "who can take bread"],
    question: "Who can take bread out in a bakery batch?",
    answer: "Staff switched on for **Bakery** in **Manage** → **Staff** → **Staff Page**, or a wholesale customer. They do not need to be able to sell at the till.",
  },
  {
    keywords: ["ai", "assistant", "ai assistant", "artificial intelligence", "gemini", "openai", "ai key", "set up ai", "ai setup", "ai not working", "ai engine"],
    question: "How do I use the AI Assistant?",
    answer: "Go to **Support** → **AI Assistant**.\n- **Ask** answers questions about the business and about using the app. It only sees the figures you are allowed to see.\n- **Summary** is a short write-up of the period, with what went well, risks and suggestions, from the figures your account can see.\n- **Advice** is for one location at a time: choose the Warehouse or the Hotel at the top. Restock and product advice use that location's own stock and sales, and suggest moving stock from the other location when it has some to spare. Baking advice is under the Warehouse and room advice under the Hotel. You see the kinds your account has access to. An admin asks for advice and approves or rejects each one; nothing in the business is changed by them.\n\nThe AI needs a key from Google (Gemini) or OpenAI, added to the server's settings as GEMINI_API_KEY or OPENAI_API_KEY. An admin can check it under **AI Engine**. The AI receives totals and product names, never customer or guest names or phone numbers.",
  },
];

export const SECTION_DEFINITIONS = [
  { key: "pos", label: "POS & Till", keywords: ["pos", "till", "checkout", "split payment", "held transaction", "tender", "receipt", "missing product"] },
  { key: "stock", label: "Stock & Inventory", keywords: ["stock", "inventory", "product", "restock", "stock take", "expiry", "fifo", "batch", "adjustment", "operational loss", "category", "pack", "location stock", "location items"] },
  { key: "procurement", label: "Procurement", keywords: ["vendor", "supplier", "purchase order", "payment tracker", "receive"] },
  { key: "reporting", label: "Reporting & EOD", keywords: ["report", "sales report", "sales total", "discount", "refund", "completed transactions", "transaction search", "end of day", "eod", "till variance", "employees", "locations", "categories"] },
  { key: "accounting", label: "Accounting", keywords: ["accounting", "profit and loss", "balance sheet", "trial balance", "general ledger", "journal", "chart of accounts", "sync accounting"] },
  { key: "users", label: "Users & Setup", keywords: ["user", "permission", "role", "location", "receipt", "hero promo", "setup", "access", "admin email", "theme", "color"] },
  { key: "orders", label: "Orders & Customers", keywords: ["order", "customer", "promotion", "campaign", "fulfilment"] },
  { key: "hotel", label: "Hotel", keywords: ["hotel", "reservation", "room", "guest", "occupancy", "check in"] },
  { key: "bakery", label: "Bakery", keywords: ["bakery", "bread", "baking", "pastry", "batch out"] },
  { key: "ai", label: "AI Assistant", keywords: ["ai", "assistant", "gemini", "openai"] },
  { key: "support", label: "Support", keywords: ["support", "ticket", "help"] },
];

export const QUESTION_SECTION_MAP = {
  "How do I add a new product?": "stock",
  "How do I manage stock levels?": "stock",
  "How do stock movements work?": "stock",
  "How do I perform a stock take?": "stock",
  "How do I count stock with a phone?": "stock",
  "How do I record an expense?": "accounting",
  "How do I manage vendors?": "procurement",
  "How does the Vendor Payment Tracker work?": "procurement",
  "How do I view sales reports?": "reporting",
  "Why do sales report totals differ from discounts or refunds?": "reporting",
  "How do I add and manage staff?": "users",
  "How do staff roles work?": "users",
  "How do I edit or refund a transaction?": "reporting",
  "How do I find a completed transaction quickly?": "reporting",
  "How do I manage store locations?": "users",
  "Why is a product missing from a location or Till?": "stock",
  "How do I assign products to a location?": "users",
  "How do I track assets and maintenance?": "accounting",
  "How do I set up promotions?": "orders",
  "How do I manage user access and permissions?": "users",
  "How do I verify or update the admin email?": "users",
  "How do I access the Point of Sale (Till)?": "pos",
  "How do I view tax reports?": "accounting",
  "How do I review expense analysis?": "accounting",
  "How does End of Day (EOD) work?": "reporting",
  "How do I investigate an End of Day variance?": "reporting",
  "What are held transactions?": "pos",
  "How do I manage product categories?": "stock",
  "How do I manage customers?": "orders",
  "How do campaigns work?": "orders",
  "How do I customize receipts?": "users",
  "How do I update the app theme or colors?": "users",
  "How do I set up payment methods (tenders)?": "pos",
  "How do I manage orders?": "orders",
  "How do I archive or restore products?": "stock",
  "Why does a product stay highlighted after I cancel Advanced edit?": "stock",
  "What is Hero-Promo Setup?": "users",
  "How do I create a support ticket?": "support",
  "How do pack/bundle products work?": "stock",
  "How does each location keep its own stock?": "stock",
  "How do I add stock that was bought for the Hotel?": "stock",
  "How do I set a different price for the Hotel?": "hotel",
  "Why does Stock Management show stock by moved-to location?": "stock",
  "How do I count pack and each products during stock take?": "stock",
  "How does expiry tracking work?": "stock",
  "Why is an expiring batch marked sold out?": "stock",
  "How do accounting reports and journals work?": "accounting",
  "How does accounting sync work?": "accounting",
  "How do I receive a purchase order into stock?": "procurement",
  "Which stock movement type should I use?": "stock",
  "What happens when I apply stock-take adjustments?": "stock",
  "How do I record operational loss or damaged stock?": "stock",
  "How do split payments work at the Till?": "pos",
  "How do order fulfilment locations work?": "orders",
  "What happens if the Till goes offline?": "pos",
  "How do hotel reservations work?": "hotel",
  "How do I check guests in and out of rooms?": "hotel",
  "Where are the hotel's products and rooms?": "hotel",
  "How do I read the hotel report?": "hotel",
  "How does the bakery work?": "bakery",
  "Who can take bread out in a bakery batch?": "bakery",
  "How do I use the AI Assistant?": "ai",
};

export const FEATURED_TOPIC_QUESTIONS = [
  "How do I add a new product?",
  "How do I manage stock levels?",
  "How does each location keep its own stock?",
  "How do I add stock that was bought for the Hotel?",
  "How do I perform a stock take?",
  "How do I count stock with a phone?",
  "What happens when I apply stock-take adjustments?",
  "Why does Stock Management show stock by moved-to location?",
  "How do I count pack and each products during stock take?",
  "Why is an expiring batch marked sold out?",
  "Which stock movement type should I use?",
  "How do I manage vendors?",
  "How do I receive a purchase order into stock?",
  "How do split payments work at the Till?",
  "How do I view sales reports?",
  "Why do sales report totals differ from discounts or refunds?",
  "How do I find a completed transaction quickly?",
  "How do accounting reports and journals work?",
  "How do I review expense analysis?",
  "How does accounting sync work?",
  "How does End of Day (EOD) work?",
  "How do I investigate an End of Day variance?",
  "How do I manage user access and permissions?",
  "How do I verify or update the admin email?",
  "Why is a product missing from a location or Till?",
  "How do I assign products to a location?",
  "How do I create a support ticket?",
  "How do hotel reservations work?",
  "How do I check guests in and out of rooms?",
  "How does the bakery work?",
  "How do I use the AI Assistant?",
  "How do I record operational loss or damaged stock?",
];

export const FEATURED_TOPICS = FEATURED_TOPIC_QUESTIONS
  .map((question) => KNOWLEDGE_BASE.find((entry) => entry.question === question))
  .filter(Boolean);

export const FEATURED_TOPIC_GROUPS = SECTION_DEFINITIONS.map((section) => ({
  ...section,
  entries: FEATURED_TOPICS.filter((entry) => QUESTION_SECTION_MAP[entry.question] === section.key),
})).filter((section) => section.entries.length > 0);

export function formatStatusLabel(value) {
  return String(value || "open").replace(/_/g, " ");
}

export function normalizeSupportText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeSupportText(value) {
  return normalizeSupportText(value).split(" ").filter((token) => token.length > 1);
}

export function getKnowledgeSection(entry) {
  return QUESTION_SECTION_MAP[entry.question] || "support";
}

export function getSectionDefinition(sectionKey) {
  return SECTION_DEFINITIONS.find((section) => section.key === sectionKey) || SECTION_DEFINITIONS[SECTION_DEFINITIONS.length - 1];
}

export function searchKnowledgeBase(query) {
  if (!query || query.trim().length < 2) return [];
  const normalizedQuery = normalizeSupportText(query);
  const words = tokenizeSupportText(query);
  
  return KNOWLEDGE_BASE
    .map((entry) => {
      let score = 0;
      const normalizedQuestion = normalizeSupportText(entry.question);
      const normalizedAnswer = normalizeSupportText(entry.answer);
      const normalizedKeywords = entry.keywords.map((keyword) => normalizeSupportText(keyword));
      const section = getSectionDefinition(getKnowledgeSection(entry));

      if (normalizedQuestion.includes(normalizedQuery)) score += 40;
      if (normalizedAnswer.includes(normalizedQuery)) score += 10;

      normalizedKeywords.forEach((keyword) => {
        if (normalizedQuery.includes(keyword) || keyword.includes(normalizedQuery)) score += 18;
      });

      words.forEach((word) => {
        if (normalizedQuestion.includes(word)) score += 6;
        if (normalizedAnswer.includes(word)) score += 2;
        normalizedKeywords.forEach((keyword) => {
          if (keyword.includes(word)) score += 5;
        });
        if (section.label.toLowerCase().includes(word)) score += 3;
        section.keywords.forEach((keyword) => {
          if (keyword.includes(word) || word.includes(keyword)) score += 3;
        });
      });

      const matchedWords = new Set(
        words.filter((word) =>
          normalizedQuestion.includes(word)
          || normalizedAnswer.includes(word)
          || normalizedKeywords.some((keyword) => keyword.includes(word))
        )
      );
      score += matchedWords.size * 2;

      return { ...entry, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

export function buildRelatedQuestions(primaryEntry, searchResults) {
  const related = [];
  const seen = new Set([primaryEntry.question]);
  const primarySection = getKnowledgeSection(primaryEntry);

  const pushQuestion = (question) => {
    if (!question || seen.has(question)) return;
    seen.add(question);
    related.push(question);
  };

  searchResults.forEach((entry) => {
    if (entry.question !== primaryEntry.question && getKnowledgeSection(entry) === primarySection) {
      pushQuestion(entry.question);
    }
  });

  KNOWLEDGE_BASE.forEach((entry) => {
    if (entry.question !== primaryEntry.question && getKnowledgeSection(entry) === primarySection) {
      pushQuestion(entry.question);
    }
  });

  searchResults.forEach((entry) => {
    if (entry.question !== primaryEntry.question) {
      pushQuestion(entry.question);
    }
  });

  return related.slice(0, 3);
}
