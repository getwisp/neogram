import { describe, expect, it } from 'vitest';
import { buildAndroidGeoUrl, buildAppleMapsUrl, buildGoogleMapsUrl } from './location';

describe('map links', () => {
  const cafe = { lat: 52.52, lon: -13.405, label: 'Café (Mitte) & Bar' };

  it('point Apple Maps and Google Maps at the place', () => {
    expect(buildAppleMapsUrl(cafe)).toBe(
      'https://maps.apple.com/?ll=52.520000,-13.405000&q=Caf%C3%A9%20(Mitte)%20%26%20Bar',
    );
    expect(buildAppleMapsUrl({ lat: 1, lon: 2 })).toContain('q=1.000000%2C2.000000');
    expect(buildGoogleMapsUrl(cafe)).toBe(
      'https://www.google.com/maps/search/?api=1&query=52.520000%2C-13.405000',
    );
  });

  it('give Android a pin with the label, whose own parentheses do not end it early', () => {
    expect(buildAndroidGeoUrl(cafe)).toBe(
      'geo:52.520000,-13.405000?q=52.520000,-13.405000(Caf%C3%A9%20%20Mitte%20%20%26%20Bar)',
    );
    expect(buildAndroidGeoUrl({ lat: 1, lon: 2 })).toBe('geo:1.000000,2.000000?q=1.000000,2.000000');
  });
});
