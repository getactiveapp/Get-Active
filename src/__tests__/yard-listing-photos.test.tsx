import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { YardListingForm } from '@/components/yard/listing-form';
import { photoHint } from '@/features/yard/form';
import { ThemeProvider } from '@/theme';
import type { YardCategory } from '@/types/database';

const mockPickPhoto =
  jest.fn<(source: 'library' | 'camera', aspect?: [number, number]) => Promise<string | null>>();

jest.mock('@/features/profile', () => {
  const actual = jest.requireActual<typeof import('@/features/profile')>('@/features/profile');
  return {
    ...actual,
    pickPhoto: (source: 'library' | 'camera', aspect?: [number, number]) =>
      mockPickPhoto(source, aspect),
  };
});

const categories: YardCategory[] = [
  {
    id: 'cat-books',
    kind: 'item',
    name: 'Textbooks',
    slug: 'textbooks',
    sort_order: 1,
    is_active: true,
    created_at: '',
    university_id: null,
    created_by: null,
  },
  {
    id: 'cat-hair',
    kind: 'service',
    name: 'Hair and beauty',
    slug: 'hair-and-beauty',
    sort_order: 2,
    is_active: true,
    created_at: '',
    university_id: null,
    created_by: null,
  },
];

function renderForm() {
  return render(
    <ThemeProvider>
      <YardListingForm
        listing={null}
        categories={categories}
        spots={[]}
        owner={{ userId: 'seller', universityId: 'csu' }}
      />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockPickPhoto.mockReset();
});

describe('Yard photo hints', () => {
  it('asks sellers to use their own photos', () => {
    expect(photoHint('item')).toBe('Use your own photos of the actual item.');
    expect(photoHint('service')).toBe(
      'Optional. Add your own real photos of your work. Buyers trust real photos.',
    );
    expect(photoHint('item') + photoHint('service')).not.toMatch(/verified/i);
  });
});

describe('Yard listing form photos', () => {
  it('offers Take photo and Choose from library, and passes the chosen source on', async () => {
    mockPickPhoto.mockResolvedValue('file:///photo.jpg');
    await renderForm();
    expect(screen.getByText('Use your own photos of the actual item.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Take photo'));
    await waitFor(() => expect(mockPickPhoto).toHaveBeenCalledWith('camera', [4, 3]));

    await fireEvent.press(screen.getByText('Choose from library'));
    await waitFor(() => expect(mockPickPhoto).toHaveBeenCalledWith('library', [4, 3]));

    await waitFor(() => expect(screen.getByText('Photos (2/4) · at least 1')).toBeTruthy());
  });

  it('shows a clear message when camera access is denied', async () => {
    const { PhotoPermissionError } =
      jest.requireActual<typeof import('@/features/profile')>('@/features/profile');
    mockPickPhoto.mockRejectedValue(
      new PhotoPermissionError(
        'Camera access is off for Get Active. Turn it on in Settings, or choose a photo from your library.',
      ),
    );
    await renderForm();
    await fireEvent.press(screen.getByText('Take photo'));
    await waitFor(() =>
      expect(
        screen.getByText(
          'Camera access is off for Get Active. Turn it on in Settings, or choose a photo from your library.',
        ),
      ).toBeTruthy(),
    );
  });

  it('encourages real photos of their work on service listings', async () => {
    await renderForm();
    await fireEvent.press(screen.getByText('Service'));
    await waitFor(() => expect(screen.getByText('Photos (0/4) · optional')).toBeTruthy());
    expect(
      screen.getByText(
        'Optional. Add your own real photos of your work. Buyers trust real photos.',
      ),
    ).toBeTruthy();
  });
});
