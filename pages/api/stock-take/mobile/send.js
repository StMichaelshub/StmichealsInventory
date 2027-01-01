/**
 * POST /api/stock-take/mobile/send?id=… { zeroMissing }: hands the counted products to the manager.
 *
 * It can be sent part-way. The counted products go for review now, as a stock take of their own
 * (sentFrom points back here), and the rest stay on this one, on the same link, to count later. When
 * everything is counted the stock take itself goes. Approving and adjusting stock stay on the computer.
 *
 * A pack with only its packs or only its units counted goes with the other side as 0, but only once the
 * person has said so (zeroMissing); until then the answer lists them.
 */
import { mongooseConnect } from "@/lib/mongodb";
import StockTake from "@/models/StockTake";
import {
  generateStockTakeRef,
  groupByProduct,
  isCounted,
  isOpenCount,
  markItemCounted,
  productBaseName,
  recalcSummary,
} from "@/lib/stockTakeCounts";
import { answerMobile, localTime, requireActiveStaff, requireMobileSession } from "@/lib/stockTakeMobile";
import { StockTakeError, changeStockTake, refreshUncountedLines } from "@/lib/stockTakeServer";

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

async function sendToManager(req, res, session) {
  await requireActiveStaff(session);
  const by = session.staffName || "Phone";

  const { stockTake, ...result } = await changeStockTake(session.stockTakeId, async (current, dbSession) => {
    if (!isOpenCount(current)) throw new StockTakeError("This stock take has already been sent or closed", 400, { closed: true });

    const groups = groupByProduct(current.items);
    const started = groups.filter((group) => group.lines.some(isCounted));
    if (started.length === 0) throw new StockTakeError("Nothing has been counted yet.");

    const half = started.filter((group) => !group.lines.every(isCounted));
    if (half.length > 0) {
      if (req.body?.zeroMissing !== true) {
        throw new StockTakeError("Some packs have only one side counted", 409, {
          half: half.map(({ main, lines }) => ({
            name: productBaseName(lines[0].productName),
            missing: isCounted(main) ? "units" : "packs",
          })),
        });
      }
      await refreshUncountedLines(current, dbSession);
      for (const { lines } of half) for (const line of lines) if (!isCounted(line)) markItemCounted(line, 0, by);
    }

    const now = new Date();
    if (started.length === groups.length) {
      Object.assign(current, { status: "completed", completedAt: now, sentBy: by, sentAt: now });
      return { whole: true, products: started.length, left: 0, reference: current.reference };
    }

    const ready = new Set(started.map((group) => group.productId));
    const left = groups.length - started.length;
    const isReady = (item) => ready.has(String(item.productId));
    const part = new StockTake({
      reference: generateStockTakeRef(),
      title: `${current.title} (counted part)`,
      description: `${by} sent ${plural(started.length, "counted product")} from a phone on ${localTime(now)}. ${plural(left, "product")} stayed on ${current.reference} to be counted.`,
      locationId: current.locationId,
      locationName: current.locationName,
      type: current.type,
      category: current.category,
      items: current.items.filter(isReady).map((item) => item.toObject()),
      status: "completed",
      createdBy: current.createdBy,
      startedAt: current.startedAt || now,
      completedAt: now,
      sentFrom: current._id,
      sentBy: by,
      sentAt: now,
    });
    recalcSummary(part);
    await part.save({ session: dbSession });

    current.items = current.items.filter((item) => !isReady(item)).map((item) => item.toObject());
    current.status = "in-progress";
    current.sentParts.push({ stockTake: part._id, reference: part.reference, products: started.length, by, at: now });
    return { whole: false, products: started.length, left, reference: part.reference };
  });

  return res.status(200).json({ success: true, ...result });
}

export default function handler(req, res) {
  return answerMobile(res, "send", async () => {
    if (req.method !== "POST") throw new StockTakeError("Method not allowed", 405);
    const session = requireMobileSession(req);
    await mongooseConnect();
    return sendToManager(req, res, session);
  });
}
