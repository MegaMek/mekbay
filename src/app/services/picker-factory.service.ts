// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ApplicationRef, type ComponentRef, createComponent, EnvironmentInjector, inject, Injectable, Injector } from '@angular/core';
import { Subject, takeUntil } from 'rxjs';
import { OptionsService } from './options.service';
import { LayoutService } from './layout.service';
import type {
    ChoicePickerInstance,
    ChoicePickerComponent,
    NumericPickerInstance,
    NumericPickerResult,
    PickerChoice,
    PickerMode,
    PickerModePreview,
    PickerPosition,
    PickerTargetType,
    PickerValue
} from '../components/picker/picker.interface';
import { RotatingPickerComponent } from '../components/rotating-picker/rotating-picker.component';
import { LinearPickerHorizontalComponent } from '../components/linear-picker/linear-picker-horizontal.component';
import { LinearPickerVerticalComponent } from '../components/linear-picker/linear-picker-vertical.component';
import { RadialPickerComponent } from '../components/radial-picker/radial-picker.component';
import { DirectionalPickerComponent } from '../components/directional-picker/directional-picker.component';
import { outputToObservable } from '@angular/core/rxjs-interop';

/*
 * 
 * Picker Factory Service - Centralized factory for creating picker components.
 * 
 * This service provides a clean, DRY interface for creating pickers throughout the app.
 * It handles:
 * - Picker type selection based on user preferences and context
 * - Component instantiation and DOM attachment
 * - Event subscription setup
 * - Proper cleanup on destroy
 * 
 * Usage:
 *   // Numeric picker (for range selection)
 *   const instance = this.pickerFactory.createNumericPicker({
 *     min: 0,
 *     max: 10,
 *     selected: 5,
 *     position: { x: 100, y: 200 },
 *     onPick: (result) => console.log('Picked:', result.value),
 *     onCancel: () => console.log('Cancelled')
 *   });
 * 
 *   // Choice picker (for selection from list)
 *   const instance = this.pickerFactory.createChoicePicker({
 *     values: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }],
 *     selected: 'a',
 *     position: { x: 100, y: 200 },
 *     onPick: (choice) => console.log('Picked:', choice.label),
 *     onCancel: () => console.log('Cancelled')
 *   });
 */

/** Style of choice picker to use */
export type ChoicePickerStyle = 'linear' | 'radial' | 'auto';

/** Base configuration for all pickers */
interface BasePickerConfig {
    position: PickerPosition;
    title?: string | null;
    lightTheme?: boolean;
    initialEvent?: PointerEvent;
    onCancel: () => void;
}

/**
 * Ways to read a picked number, offered on the dial and on the vertical and diagonal lists: `prompt` names them,
 * `preview` says what a value comes to in one, and `onChange` reports the chosen mode (null for none).
 */
export interface PickerModesConfig {
    prompt: string;
    modes: readonly PickerMode[];
    preview: PickerModePreview;
    onChange: (mode: string | null) => void;
}

/** Configuration for numeric picker */
export interface NumericPickerConfig extends BasePickerConfig {
    min: number;
    max: number;
    threshold?: number;
    stepDegreeRange?: [number, number];
    stepRangeBounds?: [number, number];
    selected?: number;
    step?: number;
    modes?: PickerModesConfig;
    onPick: (result: NumericPickerResult) => void;
}

/** Configuration for choice picker */
export interface ChoicePickerConfig extends BasePickerConfig {
    values: PickerChoice[];
    selected?: PickerValue | null;
    /** Explicit style override (bypasses user preference) */
    style?: ChoicePickerStyle;
    /** Suggested style (can be overridden by user preference) */
    suggestedStyle?: ChoicePickerStyle;
    /** Target type hint for positioning/behavior */
    targetType?: PickerTargetType;
    /** Horizontal layout for linear picker */
    horizontal?: boolean;
    /** Alignment for linear picker */
    align?: 'topleft' | 'left' | 'center' | 'top';
    /** Shown by the vertical and diagonal lists. */
    modes?: PickerModesConfig;
    onPick: (choice: PickerChoice) => void;
}

/** Configuration for the circular attack-direction picker: the directions clockwise from the front. */
export interface DirectionalPickerConfig extends BasePickerConfig {
    values: PickerChoice[];
    onPick: (choice: PickerChoice) => void;
}

@Injectable({ providedIn: 'root' })
export class PickerFactoryService {
    private readonly appRef = inject(ApplicationRef);
    private readonly envInjector = inject(EnvironmentInjector);
    private readonly injector = inject(Injector);
    private readonly optionsService = inject(OptionsService);
    private readonly layoutService = inject(LayoutService);

    /**
     * Create a numeric picker (rotating dial) for selecting a value within a range.
     */
    createNumericPicker(config: NumericPickerConfig): NumericPickerInstance {
        const compRef = createComponent(RotatingPickerComponent, {
            environmentInjector: this.envInjector,
            elementInjector: this.injector
        });

        const instance = compRef.instance;

        // Set inputs
        compRef.setInput('min', config.min);
        compRef.setInput('max', config.max);
        compRef.setInput('threshold', config.threshold ?? null);
        compRef.setInput('selected', config.selected ?? 0);
        compRef.setInput('step', config.step ?? 1);
        compRef.setInput('position', config.position);
        compRef.setInput('title', config.title ?? null);
        compRef.setInput('lightTheme', config.lightTheme ?? false);

        if (config.initialEvent) {
            instance.initialEvent.set(config.initialEvent);
        }

        if (config.stepDegreeRange) {
            compRef.setInput('stepDegreeRange', config.stepDegreeRange);
        }
        if (config.stepRangeBounds) {
            compRef.setInput('stepRangeBounds', config.stepRangeBounds);
        }
        this.configureModes(compRef, config.modes);

        // Create destroy signal for subscription cleanup
        const destroy$ = new Subject<void>();

        // Subscribe to events with cleanup
        outputToObservable(instance.picked).pipe(takeUntil(destroy$)).subscribe(config.onPick);
        outputToObservable(instance.cancelled).pipe(takeUntil(destroy$)).subscribe(config.onCancel);

        // Attach to DOM
        this.attachToDOM(compRef);

        return {
            component: instance,
            setPosition: (position: PickerPosition) => compRef.setInput('position', position),
            destroy: () => {
                destroy$.next();
                destroy$.complete();
                this.destroyComponent(compRef);
            }
        };
    }

    /**
     * Create a choice picker (linear or radial) for selecting from a list of options.
     */
    createChoicePicker(config: ChoicePickerConfig): ChoicePickerInstance {
        const style = this.resolveChoicePickerStyle(config);

        if (style === 'radial') {
            return this.createRadialPicker(config);
        } else {
            return this.createLinearPicker(config);
        }
    }

    createDirectionalPicker(config: DirectionalPickerConfig): ChoicePickerInstance {
        const compRef = createComponent(DirectionalPickerComponent, {
            environmentInjector: this.envInjector,
            elementInjector: this.injector,
        });
        return this.configureChoicePicker(compRef, config);
    }

    /**
     * Create a linear picker explicitly.
     */
    createLinearPicker(config: ChoicePickerConfig): ChoicePickerInstance {
        if (config.horizontal) {
            const compRef = createComponent(LinearPickerHorizontalComponent, {
                environmentInjector: this.envInjector,
                elementInjector: this.injector
            });
            compRef.setInput('align', config.align ?? 'center');
            return this.configureChoicePicker(compRef, config);
        }

        const compRef = createComponent(LinearPickerVerticalComponent, {
            environmentInjector: this.envInjector,
            elementInjector: this.injector
        });
        compRef.setInput('layout', this.optionsService.options().linearPickerLayout);
        this.configureModes(compRef, config.modes);
        return this.configureChoicePicker(compRef, config);
    }

    private configureModes(
        compRef: ComponentRef<RotatingPickerComponent> | ComponentRef<LinearPickerVerticalComponent>,
        modes: PickerModesConfig | undefined,
    ): void {
        if (!modes) return;
        compRef.setInput('modes', modes.modes);
        compRef.setInput('modesPrompt', modes.prompt);
        compRef.setInput('modePreview', modes.preview);
        // The output completes with its picker.
        outputToObservable(compRef.instance.modeChanged).subscribe(modes.onChange);
    }

    private configureChoicePicker<T extends ChoicePickerComponent>(compRef: ComponentRef<T>, config: ChoicePickerConfig): ChoicePickerInstance {
        const instance = compRef.instance;

        compRef.setInput('title', config.title ?? null);
        compRef.setInput('selected', config.selected ?? null);
        compRef.setInput('position', config.position);
        compRef.setInput('lightTheme', config.lightTheme ?? false);
        instance.values.set(config.values);

        if (config.initialEvent) {
            instance.initialEvent.set(config.initialEvent);
        }

        const destroy$ = new Subject<void>();

        outputToObservable(instance.picked).pipe(takeUntil(destroy$)).subscribe(config.onPick);
        outputToObservable(instance.cancelled).pipe(takeUntil(destroy$)).subscribe(config.onCancel);

        this.attachToDOM(compRef);

        return {
            component: instance,
            setPosition: (position: PickerPosition) => compRef.setInput('position', position),
            destroy: () => {
                destroy$.next();
                destroy$.complete();
                this.destroyComponent(compRef);
            }
        };
    }

    /**
     * Create a radial picker explicitly.
     */
    createRadialPicker(config: ChoicePickerConfig): ChoicePickerInstance {
        const compRef = createComponent(RadialPickerComponent, {
            environmentInjector: this.envInjector,
            elementInjector: this.injector
        });

        const instance = compRef.instance;

        // Set inputs
        compRef.setInput('title', config.title ?? null);
        compRef.setInput('selected', config.selected ?? null);
        compRef.setInput('position', config.position);
        compRef.setInput('lightTheme', config.lightTheme ?? false);
        instance.values.set(config.values);

        if (config.initialEvent) {
            instance.initialEvent.set(config.initialEvent);
        }

        // Create destroy signal for subscription cleanup
        const destroy$ = new Subject<void>();

        // Subscribe to events with cleanup
        outputToObservable(instance.picked).pipe(takeUntil(destroy$)).subscribe(config.onPick);
        outputToObservable(instance.cancelled).pipe(takeUntil(destroy$)).subscribe(config.onCancel);

        // Attach to DOM
        this.attachToDOM(compRef);

        return {
            component: instance,
            setPosition: (position: PickerPosition) => compRef.setInput('position', position),
            destroy: () => {
                destroy$.next();
                destroy$.complete();
                this.destroyComponent(compRef);
            }
        };
    }

    /**
     * Resolve which choice picker style to use based on config and user preferences.
     */
    private resolveChoicePickerStyle(config: ChoicePickerConfig): 'linear' | 'radial' {
        // Explicit style always wins
        if (config.style && config.style !== 'auto') {
            return config.style;
        }

        // Check user preference
        const userPreference = this.optionsService.options().pickerStyle;
        if (userPreference !== 'default') {
            return userPreference;
        }

        // Use suggested style if provided and not 'auto'
        if (config.suggestedStyle && config.suggestedStyle !== 'auto') {
            return config.suggestedStyle;
        }

        // Default: linear for desktop, radial for touch
        return this.layoutService.isTouchInput() ? 'radial' : 'linear';
    }

    /**
     * Attach component to DOM and Angular's view tree.
     */
    private attachToDOM(compRef: ComponentRef<unknown>): void {
        document.body.appendChild(compRef.location.nativeElement);
        this.appRef.attachView(compRef.hostView);
    }

    /**
     * Clean up component from DOM and Angular's view tree.
     */
    private destroyComponent(compRef: ComponentRef<unknown>): void {
        this.appRef.detachView(compRef.hostView);
        compRef.destroy();
    }
}
