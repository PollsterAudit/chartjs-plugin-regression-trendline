import {Util} from "./util.mjs";

/**
 * Utility class containing the methods used to calculate the Regression Trendline
 */
export class RegressionCalculator {
    static computeRegression(data, type = 'linear', degree = 2, span = 0.3) {
        // Default missing or invalid weights to 1, and ignore points that don't have any weight
        data = data
            .map(p => ({ ...p, weight: Number.isFinite(p.weight) ? p.weight : 1 }))
            .filter(p => p.weight > 0);
        if (!data.length) {
            return () => NaN;
        }

        // log(x) can't be shifted, so these need the original x-values
        if (type === 'logarithmic' || type === 'power') {
            return RegressionCalculator.fallbackRegression(data, type, degree);
        }

        // Determine the minimum x-value for normalization
        const xMin = data.reduce((min, p) => Math.min(min, p.x), Infinity);

        // Normalize x-values
        const normalizedData = data.map(p => ({
            ...p,
            x: p.x - xMin
        }));

        // Compute regression on normalized data
        const regression = (type === 'local')
            ? RegressionCalculator.computeLocalRegression(normalizedData, degree, span)
            : RegressionCalculator.fallbackRegression(normalizedData, type, degree);

        // Adjust prediction function to account for normalization
        return (x) => regression(x - xMin);
        // equation: regression.equation
    }

    static computeLocalRegression(data, degree = 2, span = 0.3) {
        // For local regression, data is assumed normalized and may contain "weight".
        // A polynomial of degree n can only be fitted using at least n + 1 distinct x-values
        const distinctCount = new Set(data.map(p => p.x)).size;
        const localDegree = Math.min(degree, distinctCount - 1);
        const bandwidth = Math.min(data.length, Math.max(1, Math.floor(span * data.length)));

        return (x0) => {
            // Compute distances using normalized x values.
            const sorted = data
                .map(p => ({ point: p, dist: Math.abs(p.x - x0) }))
                .sort((a, b) => a.dist - b.dist);

            // Distance needed to reach enough distinct x-values
            const distinct = new Set();
            let minDist = 0;
            for (const { point, dist } of sorted) {
                distinct.add(point.x);
                if (distinct.size > localDegree) {
                    minDist = dist;
                    break;
                }
            }

            // The tricube weight reaches 0 at maxDist, so the neighborhood must extend past the points that are needed
            const maxDist = Math.max(sorted[bandwidth - 1].dist, minDist * 1.5) || Number.MIN_VALUE;
            const neighbors = sorted.filter(({ dist }) => dist < maxDist);

            const tricube = d => {
                const w = 1 - Math.pow(d / maxDist, 3);
                return Math.pow(Math.max(0, w), 3);
            };

            // Multiply the tricube weight with the custom point weight
            const W = neighbors.map(({ point, dist }) => tricube(dist) * (point.weight || 1));
            // Center on x0 and scale to [-1, 1], so that the solver behaves the same for any range of x-values
            const X = neighbors.map(({ point }) =>
                Array.from({ length: localDegree + 1 }, (_, d) => Math.pow((point.x - x0) / maxDist, d))
            );
            const Y = neighbors.map(({ point }) => point.y);

            // Weighted least squares: solve (Xᵗ W X) β = Xᵗ W y
            const XT = Util.transpose(X);
            const WX = XT.map((row, j) =>
                row.map((val, i) => val * W[i])
            );
            const XTWX = Util.multiply(WX, X);
            const XTWY = WX.map((row) =>
                row.reduce((sum, v, i) => sum + v * Y[i], 0)
            );
            const coeffs = RegressionCalculator.solvePolynomial(XTWX, XTWY);

            return coeffs[0]; // x0 is at 0, so only the constant is left
        };
        // equation: `local regression (degree ${degree}, span ${span})`
    }

    // Solves the coefficients of a polynomial, lowering the degree if there isn't enough usable data to solve it.
    static solvePolynomial(A, b) {
        for (let n = A.length; n > 1; n--) {
            try {
                // The first n rows & columns are the same system, for a polynomial of degree n - 1
                return Util.gaussJordanSolve(A.slice(0, n).map(row => row.slice(0, n)), b.slice(0, n));
            } catch {
                // Try again with a lower degree
            }
        }
        return [b[0] / A[0][0]]; // Weighted average
    }

    static fallbackRegression(data, type, degree) {
        // Points without a logarithm can't be part of the regression
        if (type === 'logarithmic' || type === 'power') {
            data = data.filter(p => p.x > 0);
        }
        if (type === 'exponential' || type === 'power') {
            data = data.filter(p => p.y > 0);
        }

        // Extract normalized x and y arrays from data.
        const x = data.map(p => p.x);
        const y = data.map(p => p.y);
        const weights = data.map(p => p.weight || 1);

        const weightedSum = (arr) => arr.reduce((sum, v, i) => sum + v * weights[i], 0);
        const sumWeights = weights.reduce((a, b) => a + b, 0);
        const weightedMean = (arr) => weightedSum(arr) / sumWeights;

        if (type === 'linear') {
            const xMean = weightedMean(x);
            const yMean = weightedMean(y);
            const denominator = weightedSum(x.map(xi => (xi - xMean) ** 2));

            if (denominator === 0 || new Set(x).size < 2) {
                return () => yMean;
                // equation: `y = ${yMean.toFixed(2)} (flat line)`
            }

            const slope = weightedSum(x.map((xi, i) => (xi - xMean) * (y[i] - yMean))) / denominator;
            const intercept = yMean - slope * xMean;

            return x => slope * x + intercept;
            // equation: `y = ${slope.toFixed(2)}x + ${intercept.toFixed(2)}`
        }

        if (type === 'exponential') {
            // Transform y values and use linear regression on the log scale.
            const logY = y.map(v => Math.log(v));
            const lin = RegressionCalculator.fallbackRegression(
                data.map((p, i) => ({ x: p.x, y: logY[i], weight: weights[i] })),
                'linear'
            );
            return xVal => Math.exp(lin(xVal));
            // equation: `y = exp(${lin.equation})`
        }

        if (type === 'logarithmic') {
            const logX = x.map(v => Math.log(v));
            const lin = RegressionCalculator.fallbackRegression(
                data.map((p, i) => ({ x: logX[i], y: y[i], weight: weights[i] })),
                'linear'
            );
            return xVal => lin(Math.log(xVal));
            // equation: `y = ${lin.equation} (log x)`
        }

        if (type === 'power') {
            const logX = x.map(v => Math.log(v));
            const logY = y.map(v => Math.log(v));
            const lin = RegressionCalculator.fallbackRegression(
                data.map((p, i) => ({ x: logX[i], y: logY[i], weight: weights[i] })),
                'linear'
            );
            return xVal => Math.exp(lin(Math.log(xVal)));
            // equation: `y = exp(${lin.equation})`
        }

        if (type === 'polynomial') {
            // Scale x to [0, 1], so that the solver behaves the same for any range of x-values
            const scale = x.reduce((max, v) => Math.max(max, Math.abs(v)), 0) || 1;
            // A polynomial of degree n can only be fitted using at least n + 1 distinct x-values
            const polyDegree = Math.min(degree, new Set(x).size - 1);
            const X = [], Y = [];
            // For weighted least squares, multiply each row by the square root of its weight
            for (let i = 0; i < x.length; i++) {
                const wSqrt = Math.sqrt(weights[i]);
                X[i] = [];
                for (let j = 0; j <= polyDegree; j++) {
                    X[i][j] = wSqrt * Math.pow(x[i] / scale, j);
                }
                Y[i] = wSqrt * y[i];
            }

            const XT = X[0].map((_, j) => X.map(row => row[j]));
            const XTX = XT.map(row => XT.map(col => row.reduce((a, b, i) => a + b * col[i], 0)));
            const XTY = XT.map(row => row.reduce((a, b, i) => a + b * Y[i], 0));
            const coeffs = RegressionCalculator.solvePolynomial(XTX, XTY);

            return xVal => coeffs.reduce((sum, c, i) => sum + c * ((xVal / scale) ** i), 0);
            // equation: `y = ${coeffs.map((c, i) => `${c.toFixed(2)}x^${i}`).join(' + ')}`
        }
        throw new Error(`Unsupported regression type: ${type}`);
    }
}