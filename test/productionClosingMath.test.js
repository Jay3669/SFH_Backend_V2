import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProductionReconciliation } from '../src/utils/productionClosingMath.js';

test('reconciles opening stock, production, sales, consumption, wastage and carried plates', () => {
    const result = calculateProductionReconciliation({
        openingPlates: 5,
        producedPlates: 38,
        soldPlates: 35,
        physicalRemainingPlates: 7,
        carryForwardPlates: 5,
        wastagePlates: 2,
        staffConsumptionPlates: 1,
        complimentaryPlates: 0,
        otherConsumptionPlates: 0,
    });

    assert.deepEqual(result, {
        remainingPlates: 5,
        differencePlates: 0,
        unaccountedPlates: 0,
    });
});

test('reports both quantity mismatch and remaining plates without disposition', () => {
    const result = calculateProductionReconciliation({
        openingPlates: 0,
        producedPlates: 10,
        soldPlates: 6,
        physicalRemainingPlates: 3,
        carryForwardPlates: 1,
        wastagePlates: 1,
        staffConsumptionPlates: 0,
        complimentaryPlates: 0,
        otherConsumptionPlates: 0,
    });

    assert.deepEqual(result, {
        remainingPlates: 2,
        differencePlates: 1,
        unaccountedPlates: 1,
    });
});
