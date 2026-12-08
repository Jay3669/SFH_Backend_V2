const roundQuantity = (value) => Math.round(value * 1000) / 1000;

export function calculateProductionReconciliation({
    openingPlates,
    producedPlates,
    soldPlates,
    physicalRemainingPlates,
    carryForwardPlates,
    wastagePlates,
    staffConsumptionPlates,
    complimentaryPlates,
    otherConsumptionPlates,
}) {
    const remainingPlates = roundQuantity(Math.max(0, physicalRemainingPlates - wastagePlates));
    return {
        remainingPlates,
        differencePlates: roundQuantity(
            openingPlates + producedPlates - soldPlates - staffConsumptionPlates -
            complimentaryPlates - otherConsumptionPlates - physicalRemainingPlates,
        ),
        unaccountedPlates: roundQuantity(remainingPlates - carryForwardPlates),
    };
}
