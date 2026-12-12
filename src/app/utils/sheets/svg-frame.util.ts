import { RECORD_SHEET_FONT } from './record-sheet-typography';
export interface SVGFrameOptions {
    id?: string;
    /** Nested content panels use the standard thin border without a shadow. */
    variant?: 'panel' | 'nested';
    headerWidth?: number | 'auto';
    /** Cap the tab width before compressing its title; fullWidthHeader takes precedence. */
    maxHeaderWidth?: number;
    headerFontSize?: number;
    headerHeight?: number | 'auto';
    /** Angle shared by both header sides and their border; defaults to the top-left corner angle. */
    headerAngleDegrees?: number;
    bottomLeftNotchWidth?: number;
    cornerAngleDegrees?: number | SVGFrameCornerAngleOptions;
    fullWidthHeader?: boolean;
    /** Draw only the adaptive frame outline, without a title tab. */
    showHeader?: boolean;
    /** Preserve the raised title lip without drawing a filled ribbon or title text. */
    headerStyle?: 'filled' | 'outline';
    headerFill?: string;
}

export interface SVGFrameCornerAngleOptions {
    topLeft?: number;
    topRight?: number;
    bottomRight?: number;
    bottomLeft?: number;
}

type SVGFrameCorner = keyof SVGFrameCornerAngleOptions;

interface SVGFrameCornerCut {
    // A cut is stored as a tiny right triangle: move x pixels along one edge,
    // then y pixels along the other edge, and connect those points with a slope.
    x: number;
    y: number;
}

interface SVGFrameGeometry {
    frameContract: number;
    headerFill: string;
    headerWidth: number;
    headerFontSize: number;
    headerHeight: number;
    headerTextLength: number;
    headerOffsetX: number;
    headerCut: SVGFrameCornerCut;
    /** Perpendicular gap between the header tab and the border around it. */
    headerGap: number;
    /** Y of the border above the header tab. */
    topY: number;
    bottomLeftNotchWidth: number;
    cornerAngles: Record<SVGFrameCorner, number>;
    cornerCuts: Record<SVGFrameCorner, SVGFrameCornerCut>;
    fullWidthHeader: boolean;
    showHeader: boolean;
}

/** Single source of truth for record-sheet frame and ribbon geometry.
 * Callers position the complete group and pass options; they must not rewrite
 * frame paths, ribbon offsets, or title positioning after creation.
 */
export class SvgFrameUtil {

    // The frame corners use this baseline to keep all 0-90 degree cuts in the
    // same visual family. A 45 degree cut ends up roughly 7.6 by 7.6.
    private static readonly cornerCutBaseline = 7.6;
    // Nested sub-panels sit inside a panel and use smaller cuts than their parent.
    private static readonly nestedCornerCutBaseline = 4.5;
    private static readonly defaultCornerAngleDegrees = 60;
    // The outer grey frame is drawn a little inward so its thick stroke does not
    // spill outside the requested frame box.
    private static readonly framePathInset = 2.5;
    // Y of the header tab's top, and a panel's gap between its border and that
    // tab. The x offset is adjusted for sloped borders so this is a real visual
    // gap, not just +3px.
    private static readonly headerBorderInset = 3;
    // A nested panel's thin border hugs its tab: the tab keeps its height and the
    // border above and beside it moves in.
    private static readonly nestedHeaderBorderGap = 1.5;
    // Beside a title tab the top border runs this far below the tab's top, whatever
    // the title size, so neighbouring panels align and large captions rise above
    // the border. It is the centreline of the standard 11.25-high table tab.
    private static readonly tabbedTopBorderY = 8.625;
    // The inner black path is drawn on a slightly smaller box than the grey path.
    private static readonly innerFrameContract = 1.5;
    private static readonly frameStrokeWidth = 1.932;
    // Horizontal breathing room added around auto-sized header text.
    private static readonly headerTextPadding = 13.2;
    // Top and bottom breathing room used when headerHeight is auto or explicit.
    private static readonly headerTextVerticalPadding = 2.5;
    private static readonly headerTextFontSize = RECORD_SHEET_FONT.caption;
    // Used only when the browser cannot measure SVG text, for example before the
    // document body exists. It is an approximate width-per-font-size ratio.
    private static readonly fallbackHeaderTextLengthPerFontSize = 0.8;
    // The notch reuses the bottom-right corner angle, but has its own depth.
    private static readonly bottomNotchDepth = 7.6;

    public static createSVGFrame(title: string, width: number, height: number, options: SVGFrameOptions = {}): SVGGElement {
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        if (options.id) {
            group.setAttribute('id', options.id);
        }
        const geometry = this.createFrameGeometry(title, width, options);
        // Controls that straddle the top border (e.g. unit condition buttons)
        // centre on this line; beside a title tab it runs through the tab's middle.
        const topBorderY = geometry.topY + (geometry.showHeader && !geometry.fullWidthHeader ? geometry.cornerCuts.topLeft.y : 0);
        group.setAttribute('data-mekbay-frame-top', String(topBorderY));
        // Where that border stops: the start of a cut top-right corner, or the right border.
        group.setAttribute('data-mekbay-frame-top-end', String(width - geometry.frameContract - geometry.cornerCuts.topRight.x));

        const nested = options.variant === 'nested';
        if (!nested) {
            const outerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            outerPath.setAttribute('fill', '#fff');
            outerPath.setAttribute('stroke-width', '5.2');
            outerPath.setAttribute('d', this.createSVGFramePath(width, height, geometry, true));
            outerPath.setAttribute('stroke-linejoin', 'round');
            outerPath.setAttribute('stroke', '#c7c7c7');
            group.appendChild(outerPath);
        }

        const innerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        innerPath.setAttribute('fill', '#fff');
        innerPath.setAttribute('stroke-width', String(nested ? this.frameStrokeWidth / 2 : this.frameStrokeWidth));
        innerPath.setAttribute('d', this.createSVGFramePath(width - geometry.frameContract, height - geometry.frameContract, geometry, false));
        innerPath.setAttribute('stroke-linejoin', 'round');
        innerPath.setAttribute('stroke', '#000');
        group.appendChild(innerPath);

        if (geometry.showHeader && options.headerStyle !== 'outline') {
            const header = this.createSVGFrameHeaderGroup(title, geometry);
            group.appendChild(header);
        }

        return group;
    }

    /** X of the inner edge of a panel's right border; content keeps its gutter from here. */
    public static innerRight(width: number): number {
        return width - this.innerFrameContract - this.frameStrokeWidth / 2;
    }

    /** Y of the inner edge of the border along a frame's bottom-left notch: the floor of the content above it. */
    public static innerNotchBottom(height: number, options: SVGFrameOptions = {}): number {
        const nested = options.variant === 'nested';
        const notch = this.createAngleCut(this.createCornerAngles(options.cornerAngleDegrees).bottomRight, this.bottomNotchDepth);
        return height - (nested ? 0 : this.innerFrameContract) - notch.y
            - (nested ? this.frameStrokeWidth / 2 : this.frameStrokeWidth) / 2;
    }

    /** Creates only the frame utility's title tab for unboxed diagram headings. */
    public static createSVGFrameHeader(
        title: string,
        width: number,
        options: SVGFrameOptions = {},
    ): SVGGElement {
        const geometry = this.createFrameGeometry(title, width, {
            ...options,
            headerWidth: width,
        });
        return this.createSVGFrameHeaderGroup(title, geometry);
    }

    private static createSVGFramePath(width: number, height: number, geometry: SVGFrameGeometry, outer: boolean): string {
        // The outer path has a thick grey stroke, so it starts inset. The inner
        // path has the actual black border and uses the caller's box directly.
        const xOffset = outer ? this.framePathInset : 0;
        const yOffset = outer ? this.framePathInset : 0;
        const topY = yOffset + geometry.topY;
        const rightX = width;
        const bottomY = height;
        const { topLeft, topRight, bottomRight, bottomLeft } = geometry.cornerCuts;
        // The top border starts after the top-left corner cut has climbed up to
        // the top edge. For a square corner, this is just topY.
        const upperInsetY = topY + topLeft.y;
        const tabStartX = topLeft.x + xOffset;
        const headerRightCut = geometry.headerCut;
        // The tab joins the frame path, so its right sloped side needs the same
        // border gap math as the real header geometry.
        const headerRightInset = this.createParallelInsetX(headerRightCut, geometry.headerGap);
        // Tab width is measured from the frame path's current x, not from the
        // header group's x. This keeps the frame outline aligned with the header.
        const tabWidth = Math.max(geometry.headerOffsetX + geometry.headerWidth - headerRightCut.x + headerRightInset - topLeft.x, 1);

        const path = [
            `M ${xOffset} ${upperInsetY}`,
            `L ${tabStartX} ${topY}`,
            ...(!geometry.showHeader || geometry.fullWidthHeader
                // Full-width headers use the normal top border all the way to
                // the right corner; the separate header tab is laid on top.
                ? [`L ${rightX - topRight.x} ${topY}`]
                : [
                    // Tabbed headers bend the frame outline around the header
                    // tab before continuing across the regular top edge.
                    `l ${tabWidth} 0`,
                    `l ${topLeft.x} ${topLeft.y}`,
                    `L ${rightX - topRight.x} ${upperInsetY}`
                ]),
            `l ${topRight.x} ${topRight.y}`,
            `L ${rightX} ${bottomY - bottomRight.y}`,
            `l -${bottomRight.x} ${bottomRight.y}`,
            ...this.createBottomLeftNotchPath(width, bottomY, xOffset, bottomLeft, bottomRight, geometry.cornerAngles.bottomRight, geometry.bottomLeftNotchWidth),
            'Z'
        ];

        return path.join(' ');
    }

    private static createBottomLeftNotchPath(
        width: number,
        bottomY: number,
        xOffset: number,
        bottomLeft: SVGFrameCornerCut,
        bottomRight: SVGFrameCornerCut,
        bottomRightAngle: number,
        bottomLeftNotchWidth: number
    ): string[] {
        if (bottomLeftNotchWidth <= 0) {
            return [
                `L ${bottomLeft.x + xOffset} ${bottomY}`,
                `l -${bottomLeft.x} -${bottomLeft.y}`
            ];
        }

        const notchStartX = bottomLeft.x + xOffset;
        const { notchEndX, notchSlopeEndX, notchTopY } = this.bottomNotch(
            width, bottomY, notchStartX, bottomRight, bottomRightAngle, bottomLeftNotchWidth);

        return [
            `L ${notchSlopeEndX} ${bottomY}`,
            `L ${notchEndX} ${notchTopY}`,
            `L ${notchStartX} ${notchTopY}`,
            `l -${bottomLeft.x} -${bottomLeft.y}`
        ];
    }

    /** Where a bottom-left notch that starts at `notchStartX` ends: the top of its slope, and the foot of it. */
    private static bottomNotch(width: number, bottomY: number, notchStartX: number, bottomRight: SVGFrameCornerCut,
        bottomRightAngle: number, bottomLeftNotchWidth: number,
    ): { readonly notchEndX: number; readonly notchSlopeEndX: number; readonly notchTopY: number; readonly notchCut: SVGFrameCornerCut } {
        // The notch slope follows the bottom-right angle, so the bottom details
        // look like one drawing language instead of unrelated decorations.
        const notchCut = this.createAngleCut(bottomRightAngle, this.bottomNotchDepth);
        // Keep the notch inside the bottom edge even if the caller asks for a
        // notch wider than the available space.
        const availableNotchWidth = Math.max(width - bottomRight.x - notchStartX - notchCut.x, 0);
        const notchEndX = notchStartX + Math.min(bottomLeftNotchWidth, availableNotchWidth);
        return { notchEndX, notchSlopeEndX: notchEndX + notchCut.x, notchTopY: bottomY - notchCut.y, notchCut };
    }

    /**
     * The room beside a panel's bottom-left notch, by the centre line of its black border: from the notch's slope,
     * which runs from (`left`, `slopeTop`) down to (`left` + `slope.x`, `bottom`), to the `right` border, whose
     * corner is cut by `corner`; `stroke` is that border's width.
     */
    public static bottomTab(width: number, height: number, options: SVGFrameOptions = {}): {
        readonly left: number; readonly slopeTop: number; readonly slope: SVGFrameCornerCut;
        readonly bottom: number; readonly right: number; readonly corner: SVGFrameCornerCut; readonly stroke: number;
    } {
        const geometry = this.createFrameGeometry('', width, options);
        const right = width - geometry.frameContract, bottom = height - geometry.frameContract;
        const { notchEndX, notchTopY, notchCut } = this.bottomNotch(right, bottom, geometry.cornerCuts.bottomLeft.x,
            geometry.cornerCuts.bottomRight, geometry.cornerAngles.bottomRight, geometry.bottomLeftNotchWidth);
        return { left: notchEndX, slopeTop: notchTopY, slope: notchCut, bottom, right, corner: geometry.cornerCuts.bottomRight,
            stroke: options.variant === 'nested' ? this.frameStrokeWidth / 2 : this.frameStrokeWidth };
    }

    private static createSVGFrameHeaderGroup(title: string, geometry: SVGFrameGeometry): SVGGElement {
        const header = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        header.setAttribute('transform', `translate(${geometry.headerOffsetX} ${this.headerBorderInset})`);

        const resolvedHeaderWidth = geometry.headerWidth;
        const naturalTextLength = Math.max(geometry.headerTextLength, 1);
        // A fixed or capped header width may be smaller than the title. SVG
        // textLength squeezes the title into the safe text area.
        const maxTextLength = Math.max(resolvedHeaderWidth - this.headerTextPadding, 1);
        const headerMiddle = resolvedHeaderWidth / 2;
        const headerCut = geometry.headerCut;
        // Header path coordinates are local to the header group. The middle y is
        // the point of each side tip; the top is y=0 and the bottom is height.
        const headerMiddleY = geometry.headerHeight / 2;
        const headerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        headerPath.setAttribute('fill', geometry.headerFill);
        headerPath.setAttribute('d', `M 0 ${headerMiddleY} L ${headerCut.x} 0 H ${resolvedHeaderWidth - headerCut.x} L ${resolvedHeaderWidth} ${headerMiddleY} L ${resolvedHeaderWidth - headerCut.x} ${geometry.headerHeight} H ${headerCut.x} Z`);
        header.appendChild(headerPath);
        if (!title) return header;

        const headerText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        headerText.setAttribute('x', headerMiddle.toString());
        // SVG text y is a baseline, not the visual middle. The 0.35 factor moves
        // the baseline down so the text's visible box sits near the tab center.
        headerText.setAttribute('y', (geometry.headerHeight / 2 + geometry.headerFontSize * 0.35).toString());
        headerText.setAttribute('fill', '#fff');
        headerText.setAttribute('class', 'svg-frame-title');
        headerText.setAttribute('text-anchor', 'middle');
        headerText.setAttribute('font-size', geometry.headerFontSize.toFixed(3));
        headerText.setAttribute('font-weight', '700');
        if (naturalTextLength > maxTextLength) {
            headerText.setAttribute('textLength', maxTextLength.toString());
            headerText.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        }
        headerText.textContent = title;
        header.appendChild(headerText);

        return header;
    }

    private static createFrameGeometry(title: string, width: number, options: SVGFrameOptions): SVGFrameGeometry {
        // Resolve every user option into plain numbers once. Drawing code below
        // should not need to know which values came from defaults or options.
        const nested = options.variant === 'nested';
        const cornerAngles = this.createCornerAngles(options.cornerAngleDegrees);
        const cornerCuts = this.createCornerCuts(cornerAngles,
            nested ? this.nestedCornerCutBaseline : this.cornerCutBaseline);
        const fullWidthHeader = options.fullWidthHeader ?? false;
        const showHeader = options.showHeader ?? true;
        const frameContract = nested ? 0 : this.innerFrameContract;
        // An outline lip has no tab to hug and keeps the standard gap.
        const headerGap = nested && options.headerStyle !== 'outline' ? this.nestedHeaderBorderGap : this.headerBorderInset;
        const topY = showHeader ? this.headerBorderInset - headerGap : 0;
        const headerFontSize = this.createHeaderFontSize(options.headerFontSize);
        const headerHeight = this.createHeaderHeight(options.headerHeight, headerFontSize);
        const headerAngle = this.createCornerAngle(options.headerAngleDegrees ?? cornerAngles.topLeft);
        const headerCut = this.createHeaderCut(headerAngle, headerHeight);
        // Both sides use the same cut, with at least a 1px flat top and bottom.
        const headerMinWidth = 2 * headerCut.x + 1;
        const headerTextLength = showHeader ? this.measureHeaderTextLength(title, headerFontSize) : 0;
        // The border slopes stay parallel to the header's upper edges. They run
        // from the border above the header down to the header's centerline for
        // full-width headers and to the fixed top border beside a tab. Unrelated
        // frame corners retain their own cuts.
        const headerTipY = this.headerBorderInset + headerHeight / 2;
        const borderSlopeY = showHeader && !fullWidthHeader ? this.tabbedTopBorderY : headerTipY;
        if (showHeader) {
            cornerCuts.topLeft = this.createHeaderCut(headerAngle, 2 * (borderSlopeY - topY));
            if (fullWidthHeader) cornerCuts.topRight = cornerCuts.topLeft;
        }
        // At a common height, a perpendicular inset becomes the first x gap; the
        // second moves the tip along the slope from that height to its own.
        const headerOffsetX = headerGap * Math.hypot(headerCut.x, headerCut.y) / headerCut.y
            + (borderSlopeY - headerTipY) * headerCut.x / headerCut.y;
        const fullWidthHeaderWidth = Math.max(width - frameContract - 2 * headerOffsetX, headerMinWidth);
        // Auto width means text width plus padding. Numeric width means caller is
        // deliberately fixing the tab, and long text will be squeezed later.
        const headerWidth = options.headerWidth === undefined || options.headerWidth === 'auto'
            ? Math.max(headerTextLength, 32) + this.headerTextPadding
            : options.headerWidth;

        return {
            frameContract,
            headerFill: options.headerFill ?? '#000',
            headerWidth: fullWidthHeader
                ? fullWidthHeaderWidth
                : Math.max(Math.min(headerWidth, options.maxHeaderWidth ?? Infinity), headerMinWidth),
            headerFontSize,
            headerHeight,
            headerTextLength,
            headerOffsetX,
            headerCut,
            headerGap,
            topY,
            bottomLeftNotchWidth: Math.max(options.bottomLeftNotchWidth ?? 0, 0),
            cornerAngles,
            cornerCuts,
            fullWidthHeader,
            showHeader,
        };
    }

    private static createCornerAngles(cornerAngleDegrees: SVGFrameOptions['cornerAngleDegrees']): SVGFrameGeometry['cornerAngles'] {
        if (typeof cornerAngleDegrees === 'number') {
            const cornerAngle = this.createCornerAngle(cornerAngleDegrees);
            return {
                topLeft: cornerAngle,
                topRight: cornerAngle,
                bottomRight: cornerAngle,
                bottomLeft: cornerAngle
            };
        }

        return {
            topLeft: this.createCornerAngle(cornerAngleDegrees?.topLeft),
            topRight: this.createCornerAngle(cornerAngleDegrees?.topRight),
            bottomRight: this.createCornerAngle(cornerAngleDegrees?.bottomRight),
            bottomLeft: this.createCornerAngle(cornerAngleDegrees?.bottomLeft)
        };
    }

    private static createCornerAngle(angleDegrees: number | undefined): number {
        if (angleDegrees === undefined || !Number.isFinite(angleDegrees)) {
            return this.defaultCornerAngleDegrees;
        }

        return Math.min(Math.max(angleDegrees, 0), 90);
    }

    private static createCornerCuts(
        cornerAngles: SVGFrameGeometry['cornerAngles'],
        baseline: number,
    ): SVGFrameGeometry['cornerCuts'] {
        return {
            topLeft: this.createAngleCut(cornerAngles.topLeft, baseline),
            topRight: this.createAngleCut(cornerAngles.topRight, baseline),
            bottomRight: this.createAngleCut(cornerAngles.bottomRight, baseline),
            bottomLeft: this.createAngleCut(cornerAngles.bottomLeft, baseline)
        };
    }

    private static createAngleCut(angleDegrees: number, baseline: number): SVGFrameCornerCut {
        // 0 and 90 are treated as square corners: no diagonal cut is drawn.
        if (angleDegrees <= 0 || angleDegrees >= 90) {
            return { x: 0, y: 0 };
        }

        // The baseline is the 45-degree size. Dividing by cos/sin(45) keeps a
        // 45-degree cut at baseline-by-baseline while other angles stretch x/y.
        const radians = angleDegrees * Math.PI / 180;
        return {
            x: baseline * Math.cos(radians) / Math.SQRT1_2,
            y: baseline * Math.sin(radians) / Math.SQRT1_2
        };
    }

    private static createParallelInsetX(cut: SVGFrameCornerCut, inset: number): number {
        // Square corners can use the inset directly because there is no slope to
        // measure distance from.
        if (cut.x <= 0 || cut.y <= 0) {
            return inset;
        }

        // For a sloped side, moving x by the same amount as the desired gap is
        // not enough. This converts a perpendicular gap from the slope into the
        // horizontal x offset needed at the top edge.
        return inset * (Math.hypot(cut.x, cut.y) - cut.x) / cut.y;
    }

    private static createHeaderCut(angleDegrees: number, headerHeight: number): SVGFrameCornerCut {
        // Header side tips are halfway down the tab, so each sloped side climbs
        // or drops by half the header height.
        const y = headerHeight / 2;
        if (angleDegrees <= 0 || angleDegrees >= 90) {
            return { x: 0, y };
        }

        // For the header, height is the source of truth. Once y is known, x is
        // the run needed to make the side slope match the requested angle.
        return { x: y / Math.tan(angleDegrees * Math.PI / 180), y };
    }

    private static createHeaderFontSize(headerFontSize: number | undefined): number {
        if (headerFontSize === undefined || !Number.isFinite(headerFontSize) || headerFontSize <= 0) {
            return this.headerTextFontSize;
        }

        return headerFontSize;
    }

    private static createHeaderHeight(headerHeight: SVGFrameOptions['headerHeight'], headerFontSize: number): number {
        // Auto height means: make room for the font, then add top and bottom
        // padding. Explicit height uses the same padding so callers can still
        // reason about inner text space consistently.
        const resolvedHeaderHeight = headerHeight === undefined || headerHeight === 'auto' || !Number.isFinite(headerHeight) || headerHeight <= 0
            ? headerFontSize
            : headerHeight;

        return resolvedHeaderHeight + this.headerTextVerticalPadding * 2;
    }

    private static measureHeaderTextLength(title: string, headerFontSize: number): number {
        // Auto width needs the real browser-rendered text length because Roboto
        // is proportional: W is wider than I, and bold changes widths too.
        const fallbackLength = Math.max(title.length * headerFontSize * this.fallbackHeaderTextLengthPerFontSize, 1);
        if (!document.body) {
            return fallbackLength;
        }

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.style.position = 'absolute';
        svg.style.visibility = 'hidden';
        svg.style.pointerEvents = 'none';

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'svg-frame-title');
        text.setAttribute('font-size', headerFontSize.toFixed(3));
        text.setAttribute('font-weight', '700');
        text.textContent = title;

        svg.appendChild(text);
        document.body.appendChild(svg);
        const measuredLength = text.getComputedTextLength();
        svg.remove();

        return Number.isFinite(measuredLength) && measuredLength > 0
            ? measuredLength
            : fallbackLength;
    }
}
