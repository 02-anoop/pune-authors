const inr = (n) => `₹${parseFloat(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

const parseEventRequestMessage = (messageText) => {
  if (!messageText) return {};
  const extract = (key) => {
    const regex = new RegExp(`^${key}:\\s*(.*)$`, 'im');
    const match = messageText.match(regex);
    return match ? match[1].trim() : '';
  };

  const descIdx = messageText.indexOf("Description:");
  let description = "";
  if (descIdx !== -1) {
    description = messageText
      .substring(descIdx + 12)
      .replace(/\[STATUS:\s*\w+\]/gi, "")
      .trim();
  }

  return {
    organisation: extract('Organisation'),
    proposer: extract('Proposer'),
    designation: extract('Designation'),
    activities: extract('Event Activities') || extract('Format') || extract('Type'),
    category: extract('Category'),
    audience: extract('Audience'),
    date: extract('Date'),
    time: extract('Time'),
    location: extract('Location'),
    phone: extract('Phone'),
    description,
  };
};

/**
 * Compute canonical sold count and revenue for an event across all dashboards/reports.
 * Respects positive aggSold/aggRevenue overrides (or zero overrides when no granular/POS sales exist),
 * otherwise sums confirmed POS revenue + remaining manual eventBook sales priced at overrideMrp || mrp.
 */
const computeEventRevenueAndSold = (evt, posOrdersForEvent) => {
  const ebs = (evt?.eventBooks || []).filter(eb => !eb.isArchived);
  const posList = Array.isArray(posOrdersForEvent) ? posOrdersForEvent : (evt?.posOrders || []);
  const confirmedPos = posList.filter(po => !po.paymentStatus || po.paymentStatus === 'CONFIRMED');
  const eas = evt?.eventAuthors || [];

  const ebSold = ebs.reduce((s, eb) => s + (Number(eb.soldStock) || 0), 0);
  const posQtyByBook = {};
  let posSold = 0;
  let posRev = 0;

  for (const po of confirmedPos) {
    if (Array.isArray(po.items) && po.items.length > 0) {
      for (const item of po.items) {
        const qty = Number(item.quantity) || 0;
        const price = Number(item.price) || 0;
        posSold += qty;
        posRev += qty * price;
        if (item.bookId != null) {
          posQtyByBook[item.bookId] = (posQtyByBook[item.bookId] || 0) + qty;
        }
      }
    } else {
      posRev += Number(po.totalAmount) || 0;
    }
  }

  const remainingPosByBook = { ...posQtyByBook };
  let remainingCap = Math.max(0, ebSold - posSold);
  let nonPosMrpRev = 0;
  let ebMrpRev = 0;
  for (const eb of ebs) {
    const sold = Number(eb.soldStock) || 0;
    const mrp = parseFloat(eb.overrideMrp) || parseFloat(eb.mrp) || parseFloat(eb.book?.mrp) || 0;
    ebMrpRev += sold * mrp;
    if (remainingCap <= 0) continue;
    const posForThisEb = eb.bookId != null ? Math.min(sold, remainingPosByBook[eb.bookId] || 0) : 0;
    if (eb.bookId != null && remainingPosByBook[eb.bookId]) {
      remainingPosByBook[eb.bookId] -= posForThisEb;
    }
    const extraUnits = Math.min(remainingCap, Math.max(0, sold - posForThisEb));
    remainingCap -= extraUnits;
    nonPosMrpRev += extraUnits * mrp;
  }

  const eaManualSold = eas.reduce((s, ea) => s + (Number(ea.manualTotalSold) || 0), 0);
  const eaManualRev = eas.reduce((s, ea) => s + (Number(ea.manualTotalRevenue) || 0), 0);
  const hasGranularOrPos = ebSold > 0 || posSold > 0 || eaManualSold > 0 || eaManualRev > 0;

  const sold = (evt?.aggSold != null && (Number(evt.aggSold) > 0 || !hasGranularOrPos))
    ? Number(evt.aggSold)
    : (Math.max(ebSold, posSold) || eaManualSold);

  let revenue = 0;
  if (evt?.aggRevenue != null && (Number(evt.aggRevenue) > 0 || !hasGranularOrPos)) {
    revenue = Number(evt.aggRevenue);
  } else if (posSold > 0 || ebSold > 0) {
    revenue = posRev + nonPosMrpRev;
  } else if (eaManualRev > 0) {
    revenue = eaManualRev;
  } else if (sold > 0) {
    revenue = sold * 200;
  }

  return { sold, revenue, posSold, posRev, nonPosMrpRev, ebSold, ebMrpRev };
};

module.exports = { inr, parseEventRequestMessage, computeEventRevenueAndSold };

