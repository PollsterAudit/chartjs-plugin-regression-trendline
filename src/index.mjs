import {RegressionCalculator} from "./calculator.mjs";
import {WeightStrategies} from "./weights.mjs";

/**
 * Regression Trendline Plugin.
 *
 * @author Fx Morin
 */
const regressionPlugin = {
    id: 'regressionTrendline',

    afterDatasetsUpdate(chart) {
        const pluginOptions = chart.options.plugins?.regressionTrendline;
        if (!pluginOptions?.enabled) {
            chart.regressionTrendlineCache = null;
            return;
        }

        const span = pluginOptions.span || 0.3;

        chart.data.datasets.forEach((dataset, datasetIndex) => {
            const clearDatasetCache = () => chart.regressionTrendlineCache &&
                (chart.regressionTrendlineCache[datasetIndex] = null);
            const rawData = dataset.data;
            if (!rawData?.length) {
                clearDatasetCache();
                return;
            }

            if (dataset.regressionTrendline && !dataset.regressionTrendline.showLine) {
                clearDatasetCache();
                return;
            }

            // Use the values parsed by Chart.js, so that every data format is supported (labels, dates, custom keys, etc...)
            const meta = chart.getDatasetMeta(datasetIndex);
            if (!meta.xScale || !meta.yScale) { // Charts without axes (E.x. pie)
                clearDatasetCache();
                return;
            }
            const dataPoints = [];
            for (let i = 0; i < rawData.length; i++) {
                const parsed = meta.controller.getParsed(i);
                if (!Number.isFinite(parsed?.x) || !Number.isFinite(parsed?.y)) {
                    continue; // Gaps in the data
                }
                // If a plugin option "weightField" is given, we try to use it; otherwise default weight is 1.
                const weight = Number((pluginOptions.weightField ? rawData[i]?.[pluginOptions.weightField] : null) ?? 1);
                if (weight <= 0) {
                    continue; // Not part of the regression, so the line shouldn't extend to it either
                }
                dataPoints.push({ x: parsed.x, y: parsed.y, weight });
            }

            // Must be at least 3 points
            if (dataPoints.length < 3) {
                clearDatasetCache();
                return;
            }

            // Always count every point, even when zoomed in, since the regression is also done on all of them
            const uniqueXCount = new Set(dataPoints.map(p => p.x)).size;
            if (uniqueXCount <= 1) {
                clearDatasetCache();
                return;
            }

            // Use a linear trendline when there are only 3 points
            let type = uniqueXCount < 4 ? 'linear' : (pluginOptions.type || 'local');
            const degree = pluginOptions.degree ?? 2;
            // Local regressions follow the data, all other types are smooth curves no matter how many points there are
            const defaultSteps = type === 'local' ? Math.min(50, Math.max(2, uniqueXCount / 2)) : 50;
            const steps = Math.ceil(pluginOptions.steps || defaultSteps);

            const regression = RegressionCalculator.computeRegression(dataPoints, type, degree, span);

            // Only draw the visible part of the line, without extending past the first & last points
            const xMin = Math.max(meta.xScale.min, dataPoints.reduce((min, p) => Math.min(min, p.x), Infinity));
            const xMax = Math.min(meta.xScale.max, dataPoints.reduce((max, p) => Math.max(max, p.x), -Infinity));
            if (xMin >= xMax) {
                clearDatasetCache();
                return;
            }

            // Steps should be evenly spaced on the chart, which isn't the case for the values of a logarithmic axis
            const isLogAxis = meta.xScale.type === 'logarithmic' && xMin > 0;
            const points = [];
            for (let i = 0; i <= steps; i++) {
                const x = isLogAxis
                    ? xMin * (xMax / xMin) ** (i / steps)
                    : xMin + (xMax - xMin) * i / steps;
                const y = regression(x);
                if (isFinite(y)) {
                    points.push({ x, y });
                }
            }

            if (!chart.regressionTrendlineCache) {
                chart.regressionTrendlineCache = [];
            }
            chart.regressionTrendlineCache[datasetIndex] = { type, points };
        });
    },

    beforeDatasetsDraw(chart) {
        const pluginOptions = chart.options.plugins?.regressionTrendline;
        if (!pluginOptions?.enabled) {
            return;
        }

        if (!chart.regressionTrendlineCache) {
            return;
        }

        const { ctx, chartArea } = chart;

        const borderWidth = pluginOptions.borderWidth || 2;

        chart.data.datasets.forEach((dataset, datasetIndex) => {
            const hidden = pluginOptions.hidden || !chart.isDatasetVisible(datasetIndex);
            if (hidden) {
                return;
            }

            const color = pluginOptions.color || getDatasetColor(chart, dataset, datasetIndex);

            const cache = chart.regressionTrendlineCache[datasetIndex];
            if (!cache) {
                return;
            }
            const { type, points } = cache;

            const { xScale, yScale } = chart.getDatasetMeta(datasetIndex);

            ctx.save();
            // Hide anything outside the chart area
            ctx.beginPath();
            ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height);
            ctx.clip();

            ctx.lineWidth = borderWidth;
            ctx.strokeStyle = color;

            if (type === 'linear' || type === 'exponential' || type === 'logarithmic' || type === 'power') {
                drawLinearTrendline(ctx, points,
                    pt => xScale.getPixelForValue(pt.x),
                    pt => yScale.getPixelForValue(pt.y)
                );
            } else { // Local & Polynomial
                drawCurvedTrendline(ctx, points,
                    pt => xScale.getPixelForValue(pt.x),
                    pt => yScale.getPixelForValue(pt.y)
                );
            }

            ctx.restore();
        });
    }
};

const getDatasetColor = (chart, dataset, datasetIndex) => {
    let color = dataset.borderColor;
    if (typeof color === 'function') { // Scriptable option, let Chart.js resolve it
        color = chart.getDatasetMeta(datasetIndex).controller.getStyle().borderColor;
    }
    if (Array.isArray(color)) { // Color per point
        color = color[0];
    }
    return color || 'rgba(0,0,0,0.6)';
};

const drawLinearTrendline = (ctx, points, px, py) => {
    if (points.length < 2) {
        return;
    }

    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
        const point = points[i];
        const x = px(point);
        const y = py(point);
        if (i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    }
    ctx.stroke();
};

const drawCurvedTrendline = (ctx, points, px, py) => {
    if (points.length < 2) {
        return;
    }

    const line = new Path2D();
    const tension = 0.5;

    line.moveTo(px(points[0]), py(points[0]));

    for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[i - 1] || points[i];
        const p1 = points[i];
        const p2 = points[i + 1] || p1;
        const p3 = points[i + 2] || p2;

        const x1 = px(p1);
        const y1 = py(p1);
        const x2 = px(p2);
        const y2 = py(p2);

        const cp1x = x1 + (x2 - px(p0)) / 6 * tension;
        const cp2x = x2 - (px(p3) - x1) / 6 * tension;
        const cp1y = y1 + (y2 - py(p0)) / 6 * tension;
        const cp2y = y2 - (py(p3) - y1) / 6 * tension;

        line.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x2, y2);
    }

    ctx.stroke(line);
};

// Special thanks to https://github.com/Makanz/chartjs-plugin-trendline for this v

// If we're in the browser and have access to the global Chart obj, register plugin automatically
if (typeof window !== 'undefined' && window.Chart) {
    if (window.Chart.hasOwnProperty('register')) {
        window.Chart.register(regressionPlugin);
    } else {
        window.Chart.plugins.register(regressionPlugin);
    }
}

export { regressionPlugin, WeightStrategies };
export default regressionPlugin;
