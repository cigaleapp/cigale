import type { Zoom } from './zoom.svelte.js';
import type { Rect } from '#lib/boundingboxes.js';

import { type } from 'arktype';

import { clamp, sign } from '#lib/utils.js';

/**
 * Calculate bounding rect for an image element that has object-fit: <mode>. The boundingClientRect is not the same as the actual, displayed image. We use both natural{Width,Height} and client{Width,Height} to calculate the displayed image size.
 * You can also provide the zoom state to take it into account.
 */
export function fittedImageRect(
	mode: 'contain' | 'cover' | 'fill',
	{
		clientWidth,
		clientHeight,
		clientTop,
		clientLeft,
		naturalWidth = clientWidth,
		naturalHeight = clientHeight,
	}: {
		clientWidth: number;
		clientHeight: number;
		clientTop: number;
		clientLeft: number;
		naturalWidth?: number;
		naturalHeight?: number;
	},
	zoom: Zoom | undefined
) {
	const naturalRatio = naturalWidth / naturalHeight;
	const clientRatio = clientWidth / clientHeight;

	// Size of the displayed image before zoom
	let width: number;
	let height: number;

	switch (mode) {
		case 'contain':
			[width, height] =
				naturalRatio < clientRatio
					? [clientHeight * naturalRatio, clientHeight]
					: [clientWidth, clientWidth / naturalRatio];
			break;
		case 'cover':
			[width, height] =
				naturalRatio > clientRatio
					? [clientHeight * naturalRatio, clientHeight]
					: [clientWidth, clientWidth / naturalRatio];
			break;
		case 'fill':
			[width, height] = [clientWidth, clientHeight];
			break;
	}

	// An axis that is locked has no scale or translate applied (see Zoom.cssTransforms)
	const scaleX = zoom && zoom.zoomlock !== 'x' ? zoom.scale : 1;
	const scaleY = zoom && zoom.zoomlock !== 'y' ? zoom.scale : 1;
	const originX = zoom && zoom.zoomlock !== 'x' ? zoom.origin.x : 0;
	const originY = zoom && zoom.zoomlock !== 'y' ? zoom.origin.y : 0;

	width *= scaleX;
	height *= scaleY;

	return {
		width,
		height,
		// The css transform is `scale() translate()`, so the translation is itself scaled
		x: clientLeft + (clientWidth - width) / 2 + originX * scaleX,
		y: clientTop + (clientHeight - height) / 2 + originY * scaleY,
	};
}

export class NewBoundingBox {
	/**
	 * Limits for the resulting bounding box. Coordinates will be clamped to these values.
	 */
	limits: Rect = {
		x: 0,
		y: 0,
		width: 0,
		height: 0,
	};

	createMode = $state<'clickanddrag' | '2point' | '4point' | 'off'>('clickanddrag');

	setCreateMode(mode: typeof this.createMode) {
		this.createMode = mode;
	}

	clickanddrag = $state({
		x: 0,
		y: 0,
		width: 0,
		height: 0,
		dragDirection: {
			x: 0 as -1 | 0 | 1,
			y: 0 as -1 | 0 | 1,
		},
	});

	points = $state([] as Array<{ x: number; y: number }>);

	/**
	 * The bounding box has enough data to be created
	 */
	ready = $derived.by(() => {
		if (this.createMode === 'clickanddrag') {
			return type({
				x: 'number > 0',
				y: 'number > 0',
				width: 'number > 0',
				height: 'number > 0',
			}).allows(this.clickanddrag);
		}

		if (this.createMode == '2point') {
			return this.points.length >= 2;
		}

		if (this.createMode === '4point') {
			return this.points.length >= 4;
		}

		return false;
	});

	clamp(rect: Rect): Rect {
		return {
			x: clamp(rect.x, this.limits.x, this.limits.width),
			y: clamp(rect.y, this.limits.y, this.limits.height),
			width: clamp(rect.width, 0, this.limits.width - rect.x),
			height: clamp(rect.height, 0, this.limits.height - rect.y),
		};
	}

	x = $derived.by(() => {
		if (this.createMode === 'clickanddrag') return this.clickanddrag.x;
		if (this.createMode === 'off') return 0;
		return Math.min(...this.points.map((point) => point.x));
	});

	y = $derived.by(() => {
		if (this.createMode === 'clickanddrag') return this.clickanddrag.y;
		if (this.createMode === 'off') return 0;
		return Math.min(...this.points.map((point) => point.y));
	});

	width = $derived.by(() => {
		if (this.createMode === 'clickanddrag') return this.clickanddrag.width;
		if (this.createMode === 'off') return 0;
		return Math.max(...this.points.map((point) => point.x)) - this.x;
	});

	height = $derived.by(() => {
		if (this.createMode === 'clickanddrag') return this.clickanddrag.height;
		if (this.createMode === 'off') return 0;
		return Math.max(...this.points.map((point) => point.y)) - this.y;
	});

	/**
	 * A new point was just clicked: register it.
	 * clickanddrag: sets x, y
	 * 2point: sets x1, y1 then x2, y2
	 * 4point: sets topleft, topright, bottomright, bottomleft
	 */
	registerPoint(x: number, y: number) {
		if (this.createMode === 'off') {
			return;
		}

		if (this.createMode === 'clickanddrag') {
			this.clickanddrag = { ...this.clickanddrag, x, y };
			return;
		}

		this.points.push({ x, y });
	}

	registerMovement(dx: number, dy: number) {
		if (this.createMode !== 'clickanddrag') return;

		const { width, height } = this.clickanddrag;

		if (width <= 0 || height <= 0) {
			this.clickanddrag.dragDirection = {
				x: sign(dx),
				y: sign(dy),
			};
		}

		const { x: xdir, y: ydir } = this.clickanddrag.dragDirection;

		// Drag direction: topleft -> bottomright
		if (xdir > 0 && ydir > 0) {
			this.clickanddrag.width += dx;
			this.clickanddrag.height += dy;
		}
		// Drag direction: bottomright -> topleft
		if (xdir < 0 && ydir < 0) {
			this.clickanddrag.x += dx;
			this.clickanddrag.y += dy;
			this.clickanddrag.width -= dx;
			this.clickanddrag.height -= dy;
		}
		// Drag direction: topright -> bottomleft
		if (xdir < 0 && ydir > 0) {
			this.clickanddrag.x += dx;
			this.clickanddrag.height += dy;
			this.clickanddrag.width -= dx;
		}
		// Drag direction: bottomleft -> topright
		if (xdir > 0 && ydir < 0) {
			this.clickanddrag.y += dy;
			this.clickanddrag.width += dx;
			this.clickanddrag.height -= dy;
		}

		const clamped = this.clamp({
			x: this.clickanddrag.x,
			y: this.clickanddrag.y,
			width: this.clickanddrag.width,
			height: this.clickanddrag.height,
		});

		this.clickanddrag.x = clamped.x;
		this.clickanddrag.y = clamped.y;
		this.clickanddrag.width = clamped.width;
		this.clickanddrag.height = clamped.height;
	}

	rect() {
		return this.clamp({
			x: this.x,
			y: this.y,
			width: this.width,
			height: this.height,
		});
	}

	reset() {
		this.clickanddrag = {
			x: 0,
			y: 0,
			width: 0,
			height: 0,
			dragDirection: {
				x: 0,
				y: 0,
			},
		};
		this.points = [];
	}

	constructor({ limits }: { limits: Rect }) {
		this.limits = limits;
		this.clickanddrag = {
			x: 0,
			y: 0,
			width: 0,
			height: 0,
			dragDirection: {
				x: 0,
				y: 0,
			},
		};
		this.points = [];
	}
}
