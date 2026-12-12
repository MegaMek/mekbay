import type {
    PipPoint,
    PipRenderOptions,
    PipShapeSpan,
} from './pip-renderer.types';
import { PipRendererShared } from './pip-renderer.shared';
import type { PipShapeProfile } from './pip-shape-profile';
import { MIN_PIP_SHAPE_SIZE } from './pip-shape-profile-generator';

interface DistributedPipLayout {
    readonly points: readonly PipPoint[];
    readonly maximumRadius: number;
    readonly evenness: number;
}

interface PipShapeBand {
    readonly top: number;
    readonly bottom: number;
    readonly spans: readonly PipShapeSpan[];
}

interface DistributedPipRow {
    left: number;
    top: number;
    right: number;
    count: number;
}

type DistributedPipSplitAlignment = 'top' | 'bottom' | 'center';

const DISTRIBUTED_PIP_SPLIT_ALIGNMENT: DistributedPipSplitAlignment = 'top';

export class DistributedPipRenderer {

    /**
     * `rowHeight`: the row pitch below which rows interlock. The profile's own rows give it, unless the profile is
     * read finer than the layout's rows are meant to be.
     */
    public static createPips(
        shapeProfile: PipShapeProfile,
        count: number,
        options: PipRenderOptions = {},
        type = 'shield',
        location = '',
        rowHeight = shapeProfile.averageSpanHeight,
    ): SVGGElement | null {
        if (!Number.isFinite(count) || count <= 0) {
            return null;
        }

        const pipCount = Math.floor(count);
        if (pipCount <= 0) {
            return null;
        }

        const sortedRows = shapeProfile.spans;
        const {
            left: minX,
            top: minY,
            right: maxX,
            bottom: maxY,
        } = shapeProfile.bounds;
        const boundsWidth = maxX - minX;
        const boundsHeight = maxY - minY;
        const averageHeight = rowHeight;
        const averageWidth = shapeProfile.averageSpanWidth;
        if (boundsWidth <= 0 || boundsHeight <= 0 || averageHeight <= 0 || averageWidth <= 0) {
            return null;
        }

        const requestedRadius = PipRendererShared.getRequestedPipRadius(options);
        const strokeWidthRatio = PipRendererShared.getStrokeWidthRatio(options);
        // The clear space between neighbours grows with the pip and its stroke. A gap the caller sets is kept as it is.
        const ownGap = Number.isFinite(options.pipGap);
        const pipGap = ownGap ? PipRendererShared.getPipGap(options) : 0;
        const pipGapPerRadius = ownGap ? 0 : PipRendererShared.getPipGapPerRadius(strokeWidthRatio);
        const layout = this.getBestLayout(
            sortedRows,
            pipCount,
            minX,
            minY,
            maxX,
            maxY,
            boundsHeight,
            averageHeight,
            averageWidth,
            PipRendererShared.getInset(options),
            pipGap,
            pipGapPerRadius,
            strokeWidthRatio,
            requestedRadius,
        );
        if (!layout) {
            return null;
        }
        const radius = PipRendererShared.getPipRadiusWithinBounds(
            requestedRadius,
            options,
            layout.maximumRadius,
        );

        const group = PipRendererShared.createGroup(options, type, location, pipCount, 'distributed');
        const strokeWidth = radius * strokeWidthRatio;
        for (const point of layout.points) {
            group.appendChild(PipRendererShared.createPipElement(
                point,
                radius,
                options,
                strokeWidth,
            ));
        }
        return group;
    }

    private static getBestLayout(
        sortedRows: readonly PipShapeSpan[],
        pipCount: number,
        minX: number,
        minY: number,
        maxX: number,
        maxY: number,
        boundsHeight: number,
        averageHeight: number,
        averageWidth: number,
        inset: number,
        pipGap: number,
        pipGapPerRadius: number,
        strokeWidthRatio: number,
        requestedRadius: number,
    ): DistributedPipLayout | null {
        const availableHeight = boundsHeight - inset * 2;
        const availableAverageWidth = averageWidth - inset * 2;
        if (availableHeight <= 0 || availableAverageWidth <= 0) {
            return null;
        }
        const availableMinY = minY + inset;
        const bands = this.bands(sortedRows);
        const footprint = PipRendererShared.getPipFootprintFactor(strokeWidthRatio);
        const largestPip = requestedRadius * footprint;
        // How far apart the centres of two pips of a footprint radius sit at least.
        const apart = (reach: number): number => 2 * reach + pipGap + pipGapPerRadius * reach / footprint;
        let bestLayout: DistributedPipLayout | null = null;
        for (let rowCount = 1; rowCount <= pipCount; rowCount++) {
            const columnCount = Math.max(1, Math.ceil(pipCount / rowCount));
            let spacing = availableHeight / rowCount;
            // Neighbouring pips sit at most a staggered diagonal apart, so more rows cannot beat the best radius.
            if (bestLayout
                && (Math.SQRT2 * spacing - pipGap) / (2 * footprint + pipGapPerRadius) < bestLayout.maximumRadius) {
                break;
            }
            const staggered = spacing < averageHeight;

            const layoutRows: DistributedPipRow[] = [];
            let yPosition = Math.max(
                availableMinY,
                availableMinY + (availableHeight - spacing * rowCount) / 2 + spacing * 0.5,
            );
            let shift = 0;
            let parity = columnCount % 2;
            // With a row for every pip the pips run down the shape, one to a row in the row's widest stretch:
            // counting by width would bunch them in the wide parts and leave the narrow ones empty.
            const single = columnCount === 1 && !staggered;
            // The largest pip this many rows and columns leave room for: half a row down (the diagonal when rows
            // interlock) and half a column across.
            const largestReach = Math.min(
                staggered ? spacing * Math.SQRT1_2 : spacing / 2,
                availableAverageWidth / columnCount * (staggered ? 1 : 0.5),
                largestPip,
            );
            const singleFile = single
                ? this.openRows(bands, availableMinY, availableHeight, rowCount, inset, largestReach, apart)
                : null;
            const reach = singleFile?.reach ?? largestReach;
            for (let index = 0; index < rowCount; index++) {
                if (singleFile) {
                    yPosition = singleFile.rows[index];
                }
                const runs = this.runsAt(bands, yPosition, inset, reach);
                const widest = runs.reduce((best, run) => run.right - run.left > best.right - best.left ? run : best);
                for (const run of runs) {
                    const { left, right } = run;
                    const rowWidth = Math.max(right - left, 0);
                    let currentCount = single
                        ? Number(run === widest && rowWidth > 0)
                        : staggered
                            ? Math.floor(columnCount * rowWidth / availableAverageWidth * 0.5)
                            : Math.floor(columnCount * rowWidth / availableAverageWidth);
                    if (!single && rowWidth > 0 && currentCount % 2 !== parity) {
                        if (shift <= 0 || currentCount === 0) {
                            currentCount++;
                            shift--;
                        } else {
                            currentCount--;
                            shift++;
                        }
                        if (currentCount * spacing * 2 > right - left && currentCount >= 2) {
                            currentCount -= 2;
                        }
                    }
                    layoutRows.push({ left, top: yPosition, right, count: currentCount });
                }
                yPosition += spacing;
                if (staggered) {
                    parity = 1 - parity;
                }
            }

            spacing = this.adjustCount(pipCount, layoutRows, staggered, spacing);

            const horizontalSpacing = staggered ? spacing * 2 : spacing;
            const density = layoutRows
                .filter(row => row.count > 1 && row.right > row.left)
                .reduce((maximum, row) => Math.max(maximum, horizontalSpacing * row.count / (row.right - row.left)), 0);
            const xSpacing = density > 1
                ? horizontalSpacing / density
                : density > 0
                    ? horizontalSpacing / Math.sqrt(density)
                    : horizontalSpacing;
            const points = this.getCenters(layoutRows, xSpacing);
            if (points.length !== pipCount) {
                continue;
            }
            // Neighbours and the outer bounds limit a pip; one alone in its row is also kept to the row's width.
            const maximumRadius = Math.min(
                PipRendererShared.getMaximumRadiusForPoints(
                    points,
                    {
                        left: minX,
                        top: minY,
                        right: maxX,
                        bottom: maxY,
                    },
                    strokeWidthRatio,
                    inset,
                    pipGap,
                    pipGapPerRadius,
                ),
                singleFile ? singleFile.reach / footprint : Infinity,
            );
            if (!Number.isFinite(maximumRadius)) {
                continue;
            }
            // No pip is drawn larger than requested, so layouts with room to spare are equals: the most even wins.
            const candidate: DistributedPipLayout = {
                points,
                maximumRadius: Math.min(maximumRadius, requestedRadius),
                evenness: this.evenness(layoutRows, availableMinY, availableHeight, availableHeight / rowCount),
            };
            if (!bestLayout
                || candidate.maximumRadius > bestLayout.maximumRadius
                || candidate.maximumRadius === bestLayout.maximumRadius && candidate.evenness > bestLayout.evenness) {
                bestLayout = candidate;
            }
        }
        return bestLayout;
    }

    /**
     * How evenly a layout spreads its pips, from 0 to 1. Three things make it even: rows at like distances, the
     * ends of the shape included; like room across for each pip, which rows of one count always have, as they line
     * up in columns; and pips about as far apart across as down.
     */
    private static evenness(rows: readonly DistributedPipRow[], top: number, height: number, pitch: number): number {
        const filled = rows.filter(row => row.count > 0 && row.right > row.left);
        const tops = [...new Set(filled.map(row => row.top))].sort((first, second) => first - second);
        const down = [
            2 * (tops[0] - top),
            ...tops.slice(1).map((rowTop, index) => rowTop - tops[index]),
            2 * (top + height - tops[tops.length - 1]),
        ];
        const across = filled.map(row => (row.right - row.left) / row.count);
        const columns = filled.every(row => row.count === filled[0].count);
        const room = filled.reduce((sum, row) => sum + row.right - row.left, 0)
            / filled.reduce((sum, row) => sum + row.count, 0);
        return Math.min(...down) / Math.max(...down)
            * (columns ? 1 : Math.min(...across) / Math.max(...across))
            * Math.min(room, pitch) / Math.max(room, pitch);
    }

    /**
     * The spans that share a height, left to right: a shape with a notch or a branch has several at one height.
     * Each band reaches at least halfway to its neighbours, as it was read: only a narrow span is stored shorter.
     */
    private static bands(spans: readonly PipShapeSpan[]): PipShapeBand[] {
        const bands: { center: number; height: number; spans: PipShapeSpan[] }[] = [];
        for (const span of spans) {
            // A narrow span is shortened about its band's middle, which every span of the band shares.
            const center = span.y + span.height / 2;
            const band = bands.find(candidate => Math.abs(candidate.center - center) < 1e-6);
            if (band) {
                band.spans.push(span);
                band.height = Math.max(band.height, span.height);
            } else {
                bands.push({ center, height: span.height, spans: [span] });
            }
        }
        bands.sort((first, second) => first.center - second.center);
        const step = Math.min(...bands.slice(1).map((band, index) => band.center - bands[index].center));
        return bands.map(band => {
            const half = Math.max(band.height, Number.isFinite(step) ? step : 0) / 2;
            return { top: band.center - half, bottom: band.center + half, spans: band.spans };
        });
    }

    /**
     * The rows of a run of one pip each, and the pip radius they have room for. The rows sit along the heights wide
     * enough for the pip, so a stretch too narrow for it is stepped over instead of leaving its pips to pile up
     * elsewhere: at equal steps with half a step free at each end or, where the pip only fits without those free
     * ends, from the first such height to the last. The radius gives way until the run fits. Null when none does.
     */
    private static openRows(
        bands: readonly PipShapeBand[],
        top: number,
        height: number,
        rowCount: number,
        inset: number,
        largestReach: number,
        apart: (reach: number) => number,
    ): { rows: number[]; reach: number } | null {
        const step = Math.min(0.25, height / (rowCount * 4));
        for (let reach = largestReach; reach > step; reach *= 0.9) {
            const open: number[] = [];
            for (let y = top + step / 2; y < top + height; y += step) {
                if (this.runsAt(bands, y, inset, reach).some(run => run.right - run.left >= 2 * reach)) {
                    open.push(y);
                }
            }
            if (open.length * step >= rowCount * apart(reach)) {
                return {
                    rows: Array.from({ length: rowCount }, (_, index) => open[Math.floor((index + 0.5) * open.length / rowCount)]),
                    reach,
                };
            }
            if (rowCount > 1 && (open.length - 1) * step >= (rowCount - 1) * apart(reach)) {
                return {
                    rows: Array.from({ length: rowCount }, (_, index) => {
                        const place = index * (open.length - 1) / (rowCount - 1);
                        return open[Math.floor(place)] + (place - Math.floor(place)) * step;
                    }),
                    reach,
                };
            }
        }
        return null;
    }

    /**
     * Where a row at `y` may hold pips of radius `reach`: each stretch in which such a pip stays inside the shape
     * at every height it covers. A band the row is not in bounds the pip only where the pip, narrowing toward its
     * top and bottom, is still that wide. What the shape profile leaves out is narrower than a pip may be, so
     * only the cap of a pip that narrow may reach there. A row with no room keeps one closed stretch, so it still
     * counts as a row.
     */
    private static runsAt(
        bands: readonly PipShapeBand[],
        y: number,
        inset: number,
        reach: number,
    ): { left: number; right: number }[] {
        let first = 0;
        for (let last = bands.length; first < last;) {
            const middle = (first + last) >> 1;
            if (bands[middle].bottom > y - reach) {
                last = middle;
            } else {
                first = middle + 1;
            }
        }
        let end = first;
        while (end < bands.length && bands[end].top < y + reach) {
            end++;
        }
        const near = bands.slice(first, end);
        const solid = Math.sqrt(Math.max(reach * reach - (MIN_PIP_SHAPE_SIZE / 2) ** 2, 0));
        let covered = y - solid;
        for (const band of near) {
            if (band.top > covered + 1e-6) {
                break;
            }
            covered = Math.max(covered, band.bottom);
        }
        let runs: { left: number; right: number }[] | null = null;
        for (const band of near) {
            const away = Math.max(band.top - y, y - band.bottom, 0);
            const slack = reach - Math.sqrt(reach * reach - away * away);
            const stretches = band.spans.map(span => ({
                left: span.x + inset - slack,
                right: span.x + span.width - inset + slack,
            }));
            runs = runs
                ? runs.flatMap(run => stretches.map(stretch => ({
                    left: Math.max(run.left, stretch.left),
                    right: Math.min(run.right, stretch.right),
                })))
                : stretches;
        }
        const open = runs && covered >= y + solid - 1e-6 ? runs.filter(run => run.right > run.left) : [];
        return open.length > 0 ? open : [{ left: 0, right: 0 }];
    }

    private static adjustCount(
        pipCount: number,
        rows: DistributedPipRow[],
        staggered: boolean,
        spacing: number,
    ): number {
        let allocated = rows.reduce((sum, row) => sum + row.count, 0);
        if (allocated === pipCount) {
            return spacing;
        }

        const adding = pipCount > allocated;
        const eligibleRows = rows
            .map((_row, index) => index)
            .filter(index => rows[index].right > rows[index].left);
        if (eligibleRows.length === 0) {
            return spacing;
        }

        const rowOrder = eligibleRows.sort((left, right) => {
            const leftRow = rows[left];
            const rightRow = rows[right];
            const densityDifference = leftRow.count / Math.max(leftRow.right - leftRow.left, 1)
                - rightRow.count / Math.max(rightRow.right - rightRow.left, 1);
            if (densityDifference !== 0) {
                return densityDifference;
            }
            const leftPriority = this.getSplitAlignmentPriority(left, rows.length);
            const rightPriority = this.getSplitAlignmentPriority(right, rows.length);
            return (adding ? leftPriority - rightPriority : rightPriority - leftPriority)
                || left - right;
        });

        const rowDelta = staggered ? 2 : 1;
        let rowIndex = 0;
        let minimum = true;
        let skipped: number;
        do {
            skipped = 0;
            while (allocated !== pipCount && skipped < rowOrder.length) {
                const index = rowOrder[rowIndex % rowOrder.length];
                const row = rows[index];
                const availableWidth = row.right - row.left;
                if (pipCount > allocated) {
                    const change = pipCount - allocated === 1 ? 1 : rowDelta;
                    if (spacing * (row.count + change) <= availableWidth) {
                        row.count += change;
                        allocated += change;
                    } else {
                        skipped++;
                    }
                } else {
                    let change = allocated - pipCount === 1 ? 1 : rowDelta;
                    if (minimum && row.count - change <= 0) {
                        change = 0;
                    } else {
                        change = Math.min(change, row.count);
                    }
                    if (change > 0) {
                        row.count -= change;
                        allocated -= change;
                    } else {
                        skipped++;
                    }
                }
                rowIndex++;
            }
            if (skipped === rowOrder.length) {
                if (allocated < pipCount) {
                    spacing *= 0.95;
                } else {
                    minimum = false;
                }
            }
        } while (skipped === rowOrder.length);
        return spacing;
    }

    private static getSplitAlignmentPriority(index: number, rowCount: number): number {
        switch (DISTRIBUTED_PIP_SPLIT_ALIGNMENT) {
            case 'bottom':
                return rowCount - index - 1;
            case 'center':
                return Math.abs(index - (rowCount - 1) / 2);
            case 'top':
            default:
                return index;
        }
    }

    private static getCenters(
        rows: readonly DistributedPipRow[],
        xSpacing: number,
    ): PipPoint[] {
        const points: PipPoint[] = [];
        for (const row of rows) {
            if (row.count <= 0 || row.right <= row.left) {
                continue;
            }
            const centerX = (row.left + row.right) / 2;
            const firstX = centerX - xSpacing * (row.count - 1) / 2;
            for (let index = 0; index < row.count; index++) {
                points.push({
                    x: firstX + xSpacing * index,
                    y: row.top,
                });
            }
        }
        return points;
    }
}

