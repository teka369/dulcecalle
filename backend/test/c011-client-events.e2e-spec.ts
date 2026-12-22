    expect(new Date(p.occurredAt).toISOString()).toBe(yesterday);
    expect(p.cajaDay).toBe(s.body.localDate);
  });

  it("INV-01: assigning an unassigned abono move clears customer_payments.needs_review", async () => {
    // The ledger test created a payment whose business-day timestamp is historical.
    // Seed its review state explicitly so this test isolates the assignment invariant.
    const payment = await prisma.customerPayment.findFirstOrThrow({
      where: { businessId: biz, customerId: ana },
      orderBy: { createdAt: "desc" },
    });
    await prisma.customerPayment.update({
      where: { id: payment.id },
      data: { needsReview: true },
    });
    const move = await prisma.cashMove.findFirstOrThrow({
      where: { businessId: biz, refId: payment.id },
    });
    await prisma.cashMove.update({
      where: { id: move.id },
      data: { sessionId: null, pendingForSessionId: null, needsReview: true },
    });
    // Reuse the open session created by the ledger test. The database intentionally
    // enforces one open session per business, so this test must not create a second one.
    const open = await prisma.cashSession.findFirstOrThrow({
      where: { businessId: biz, closedAt: null },
      orderBy: { openedAt: "desc" },
    });
    const r = await post(`/v1/cash/moves/${move.id}/assign`, { sessionId: open.id });
    expect([200, 201]).toContain(r.status);
    const row = await prisma.customerPayment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(row.needsReview).toBe(false);
  });
});