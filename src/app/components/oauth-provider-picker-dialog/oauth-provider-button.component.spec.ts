// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OAuthProviderButtonComponent } from './oauth-provider-button.component';

@Component({
    imports: [OAuthProviderButtonComponent],
    template: `
        <button oauthProviderButton provider="google" disabled>Link Google</button>
        <button oauthProviderButton><svg aria-hidden="true"></svg>Choose Sign-In Provider</button>
    `,
})
class ProviderButtons {}

describe('OAuthProviderButtonComponent', () => {
    it('shows the provider logo for linking and the supplied icon for the sign-in launcher', () => {
        const fixture = TestBed.createComponent(ProviderButtons);
        fixture.detectChanges();
        const [link, launcher] = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
        expect(link.disabled).toBeTrue();
        expect(link.getAttribute('data-provider')).toBe('google');
        expect(link.querySelector('img')?.getAttribute('src')).toBe('/images/google.svg');
        expect(link.textContent?.trim()).toBe('Link Google');
        expect(launcher.querySelector('img')).toBeNull();
        expect(launcher.querySelector('svg')).not.toBeNull();
        expect(launcher.textContent?.trim()).toBe('Choose Sign-In Provider');
    });
});
