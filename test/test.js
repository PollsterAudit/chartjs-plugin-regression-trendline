import { Util } from "../src/util.mjs";
import { RegressionCalculator } from "../src/calculator.mjs";
import { WeightStrategies } from "../src/weights.mjs";
import regressionTrendline from "../src/index.mjs";
import { createRequire } from "module";
import { existsSync } from "fs";
import assert from "assert";

function testTranspose() {
    const matrix = [
        [1, 2, 3],
        [4, 5, 6]
    ];
    const expected = [
        [1, 4],
        [2, 5],
        [3, 6]
    ];
    const result = Util.transpose(matrix);
    assert.deepStrictEqual(result, expected);
}

function testMultiply() {
    const A = [
        [1, 2],
        [3, 4]
    ];
    const B = [
        [5, 6],
        [7, 8]
    ];
    const expected = [
        [1 * 5 + 2 * 7, 1 * 6 + 2 * 8],
        [3 * 5 + 4 * 7, 3 * 6 + 4 * 8]
    ]; // i.e., [[19, 22], [43, 50]]
    const result = Util.multiply(A, B);
    assert.deepStrictEqual(result, expected);
}

function testLinearSystem() {
    assert.deepEqual([1,2], Util.gaussJordanSolve([[1,2],[3,4]], [5,11]));
}

function testThrowOnInvalidSolution() {
    Util.gaussJordanSolve([[1,0,0],[0,0,1],[0,0,2]], [1,1,1]);
}

function testSimpleGaussJordanSolve() {
    const A = [
        [2, 1],
        [1, 3]
    ];
    const b = [5, 7]; // 2x + y = 5, x + 3y = 7
    const expected = [1.6, 1.8]; // ~ x = 1.6, y = 1.8
    const solution = Util.gaussJordanSolve(A, b);
    // Check each value with a tolerance to handle floating point arithmetic.
    expected.forEach((val, idx) => {
        assert(Math.abs(solution[idx] - val) < 1e-10, `Index ${idx}: expected ${val}, but got ${solution[idx]}`);
    });
}

function testLocalRegression() {
    // For a simple line y = 2 + 3x, let’s build normalized data points.
    const data = [];
    for (let x = 0; x <= 1; x += 0.1) {
        data.push({ x: x, y: 2 + 3 * x });
    }
    // Use linear (degree 1) regression with a span that uses half of the available points.
    const predictor = RegressionCalculator.computeLocalRegression(data, 1, 0.5);
    const testX = 0.5;
    const predictedY = predictor(testX);
    const expectedY = 2 + 3 * testX; // which should be 3.5
    // Allow for a small error tolerance due to numerical approximations
    assert(Math.abs(predictedY - expectedY) < 0.5, `Predicted value ${predictedY} is not close to ${expectedY}`);
}

function testQuadraticFit() {
    // Create quadratic data: y = 1 + 2x + x^2 with a slight random noise.
    const data = [];
    for (let x = 0; x <= 1; x += 0.1) {
        // adding a minor noise (here noise is zeroed out for predictability)
        data.push({ x, y: 1 + 2 * x + x * x });
    }
    // Use quadratic regression (degree 2) with a span that uses about 70% of the points.
    const predictor = RegressionCalculator.computeLocalRegression(data, 2, 0.7);
    const testX = 0.75;
    const predictedY = predictor(testX);
    const expectedY = 1 + 2 * testX + testX * testX;
    // Allow a small tolerance for numeric error.
    assert(Math.abs(predictedY - expectedY) < 0.5, `Predicted value ${predictedY} is not close to ${expectedY}`);
}

function testLocalRegressionSmallDatasets() {
    // The default span used to select too few points to solve the regression, which would throw
    for (let n = 1; n <= 20; n++) {
        const data = Array.from({ length: n }, (_, i) => ({ x: i, y: 2 + 3 * i }));
        const predictor = RegressionCalculator.computeRegression(data, 'local', 2, 0.3);
        for (let x = 0; x <= n - 1; x += 0.25) {
            assert(Math.abs(predictor(x) - (2 + 3 * x)) < 1e-6, `n=${n}, x=${x}: got ${predictor(x)}`);
        }
    }
}

function testLocalRegressionSharedXValues() {
    // Many points on the same x (E.x. multiple polls on the same day), must not use up the whole neighborhood
    const data = [];
    [0, 1, 5, 6, 20, 21, 22, 40].forEach((x, i) => {
        for (let j = 0; j <= (i % 3) * 4; j++) {
            data.push({ x, y: 2 + 3 * x });
        }
    });
    const predictor = RegressionCalculator.computeRegression(data, 'local', 2, 0.3);
    for (let x = 0; x <= 40; x += 0.5) {
        assert(Math.abs(predictor(x) - (2 + 3 * x)) < 1e-6, `x=${x}: got ${predictor(x)}`);
    }
}

function testLocalRegressionLargeSpan() {
    const data = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 2 + 3 * i }));
    const predictor = RegressionCalculator.computeRegression(data, 'local', 2, 1.5);
    assert(Math.abs(predictor(5) - 17) < 1e-6);
}

function testLocalRegressionXRange() {
    // From tiny decimals to timestamps, the range of the x-values should not change the result
    const curve = i => 40 + Math.sin(i / 10);
    const points = Array.from({ length: 100 }, (_, i) => ({ x: i, y: curve(i) }));
    const expected = RegressionCalculator.computeRegression(points, 'local', 2, 0.3);
    for (const [start, step] of [[0, 1e-6], [1.7e12, 86400000]]) {
        const data = points.map(p => ({ x: start + p.x * step, y: p.y }));
        const predictor = RegressionCalculator.computeRegression(data, 'local', 2, 0.3);
        for (let i = 0; i < 100; i++) {
            assert(Math.abs(predictor(start + i * step) - expected(i)) < 1e-6, `step=${step}, i=${i}`);
        }
    }
}

function testPolynomialXRange() {
    const curve = i => 40 + 5 * (i / 100) - 3 * (i / 100) ** 3;
    for (const [start, step] of [[0, 1e-6], [1.7e12, 86400000]]) {
        const data = Array.from({ length: 200 }, (_, i) => ({ x: start + i * step, y: curve(i) }));
        const predictor = RegressionCalculator.computeRegression(data, 'polynomial', 3);
        for (let i = 0; i < 200; i++) {
            assert(Math.abs(predictor(start + i * step) - curve(i)) < 1e-6, `step=${step}, i=${i}`);
        }
    }
}

function testPolynomialDegreeTooHigh() {
    const data = [0, 1, 2, 3].map(x => ({ x, y: x * x }));
    const predictor = RegressionCalculator.computeRegression(data, 'polynomial', 5);
    data.forEach(p => assert(Math.abs(predictor(p.x) - p.y) < 1e-6));
}

function testSmallWeights() {
    const data = Array.from({ length: 30 }, (_, i) => ({ x: i, y: i * i, weight: 1e-12 }));
    for (const type of ['local', 'polynomial']) {
        const predictor = RegressionCalculator.computeRegression(data, type, 2, 0.3);
        assert(Math.abs(predictor(10) - 100) < 1e-6, `${type}: got ${predictor(10)}`);
    }
}

function testGaussJordanSolveScale() {
    // The size of the values should not change if a system is solvable
    for (const scale of [1e-12, 1, 1e12]) {
        const A = [[2 * scale, scale], [scale, 3 * scale]];
        const solution = Util.gaussJordanSolve(A, [5 * scale, 7 * scale]);
        assert(Math.abs(solution[0] - 1.6) < 1e-10 && Math.abs(solution[1] - 1.8) < 1e-10);
        assert.deepStrictEqual(A, [[2 * scale, scale], [scale, 3 * scale]]); // Input is left untouched
        assert.throws(() => Util.gaussJordanSolve([[scale, scale], [scale, scale]], [1, 1]));
    }
}

function testLinearSmallXRange() {
    const data = [0, 1, 2, 3, 4].map(i => ({ x: i * 1e-7, y: i }));
    const predictor = RegressionCalculator.computeRegression(data, 'linear');
    assert(Math.abs(predictor(4e-7) - 4) < 1e-6);
    // All on the same x, there's no slope
    const flat = RegressionCalculator.computeRegression([1, 2, 3].map(y => ({ x: 0.1, y })), 'linear');
    assert(Math.abs(flat(5) - 2) < 1e-6);
}

function testLogarithmicAndPower() {
    const xs = [1, 2, 3, 5, 8, 13, 21];
    const log = x => 2 + 3 * Math.log(x);
    const power = x => 2 * x ** 1.5;
    const logPredictor = RegressionCalculator.computeRegression(xs.map(x => ({ x, y: log(x) })), 'logarithmic');
    const powerPredictor = RegressionCalculator.computeRegression(xs.map(x => ({ x, y: power(x) })), 'power');
    xs.forEach(x => {
        assert(Math.abs(logPredictor(x) - log(x)) < 1e-6);
        assert(Math.abs(powerPredictor(x) - power(x)) < 1e-6);
    });
}

function testLogarithmIgnoresInvalidPoints() {
    const invalid = [{ x: 0, y: 5 }, { x: -1, y: 5 }];
    const xs = [1, 2, 3, 5, 8];
    const log = RegressionCalculator.computeRegression([...invalid, ...xs.map(x => ({ x, y: Math.log(x) }))], 'logarithmic');
    assert(Math.abs(log(5) - Math.log(5)) < 1e-6);
    const power = RegressionCalculator.computeRegression([...invalid, { x: 4, y: 0 }, ...xs.map(x => ({ x, y: x ** 2 }))], 'power');
    assert(Math.abs(power(5) - 25) < 1e-6);
    const exp = RegressionCalculator.computeRegression([{ x: 0, y: 0 }, ...xs.map(x => ({ x, y: Math.exp(x) }))], 'exponential');
    assert(Math.abs(exp(5) - Math.exp(5)) < 1e-6);
}

function testZeroWeight() {
    const data = Array.from({ length: 12 }, (_, i) => ({ x: i + 1, y: i + 1, weight: 1 }));
    const outliers = [{ x: 5, y: 1000, weight: 0 }, { x: 6, y: 1000, weight: -1 }];
    for (const type of ['local', 'linear', 'polynomial', 'power']) {
        const predictor = RegressionCalculator.computeRegression([...data, ...outliers], type, 2, 0.3);
        assert(Math.abs(predictor(5) - 5) < 1e-6, `${type}: got ${predictor(5)}`);
    }
    assert(Number.isNaN(RegressionCalculator.computeRegression(outliers, 'local')(5)));
}

function testLargeDatasets() {
    // Too many values to be passed as function arguments
    const values = Array.from({ length: 200000 }, (_, i) => i);
    const data = values.map(v => ({ x: v, y: v }));
    for (const type of ['linear', 'polynomial']) {
        assert(Math.abs(RegressionCalculator.computeRegression(data, type, 2)(5) - 5) < 1e-6);
    }
    assert.strictEqual(WeightStrategies.calculateMinMaxWeights(values)[199999], 1);
    assert.strictEqual(WeightStrategies.normalizeWeights(values)[199999], 1);
    assert.strictEqual(WeightStrategies.calculateSoftmaxWeights(values).length, 200000);
}

function testCalculateWeightsFn() {
    const points = [{ size: 100 }, { size: 200 }, { size: 300 }];
    const weightFn = WeightStrategies.calculateWeightsFn(points, p => p.size, WeightStrategies.calculateMinMaxWeights);
    assert.deepStrictEqual(WeightStrategies.applyWeights(points, weightFn).map(p => p.weight), [0, 0.5, 1]);
    assert.deepStrictEqual(points.map(p => p.size), [100, 200, 300]); // Order is left untouched
}

function testZScoreEmpty() {
    assert.deepStrictEqual(WeightStrategies.calculateZScoreWeights([]), []);
}

function testPackageEntry() {
    const { main } = createRequire(import.meta.url)("../package.json");
    assert(existsSync(new URL(`../${main}`, import.meta.url)), `${main} does not exist`);
    assert.strictEqual(regressionTrendline.id, 'regressionTrendline');
}

function testExtremeWeights() {
    // Only a single point has any meaningful weight
    const data = Array.from({ length: 10 }, (_, i) => ({ x: i, y: 7, weight: i === 4 ? 1 : 1e-20 }));
    for (const type of ['local', 'polynomial']) {
        const predictor = RegressionCalculator.computeRegression(data, type, 3, 0.8);
        assert(Math.abs(predictor(4.5) - 7) < 1e-6, `${type}: got ${predictor(4.5)}`);
    }
}

testTranspose();
testMultiply();
testLinearSystem();
assert.throws(function(){
    testThrowOnInvalidSolution();
});
testSimpleGaussJordanSolve();
testLocalRegression();
testQuadraticFit();
testLocalRegressionSmallDatasets();
testLocalRegressionSharedXValues();
testLocalRegressionLargeSpan();
testLocalRegressionXRange();
testPolynomialXRange();
testPolynomialDegreeTooHigh();
testSmallWeights();
testGaussJordanSolveScale();
testLinearSmallXRange();
testLogarithmicAndPower();
testLogarithmIgnoresInvalidPoints();
testZeroWeight();
testLargeDatasets();
testCalculateWeightsFn();
testZScoreEmpty();
testPackageEntry();
testExtremeWeights();
