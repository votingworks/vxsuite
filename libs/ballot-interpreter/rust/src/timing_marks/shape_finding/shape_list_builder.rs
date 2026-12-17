use std::{borrow::Borrow, ops::RangeInclusive};

use itertools::Itertools;

use crate::ballot_card::Geometry;

use super::TimingMarkShape;

/// Tracks shapes that can still match incoming slices when `add_slice` is
/// called in non-decreasing `x` order (the common case in `find_timing_mark_shapes`).
/// Falls back to full-list scans automatically if slices arrive out of order.
enum SortedColumnState {
    Empty,
    Sorted {
        cur_x: u32,
        /// Indices into `shapes` whose rightmost column is `cur_x - 1`, kept in
        /// ascending index order to match `self.shapes.iter().find_position(...)`.
        prev: Vec<usize>,
        /// Indices into `shapes` created or extended at `cur_x`.
        cur: Vec<usize>,
    },
    Unsorted,
}

/// Builds `TimingMarkShape`s by joining vertical slices of timing marks.
pub struct ShapeListBuilder {
    geometry: Geometry,
    shapes: Vec<TimingMarkShape>,
    sorted_state: SortedColumnState,
}

impl ShapeListBuilder {
    pub fn new(geometry: Geometry) -> Self {
        Self {
            geometry,
            shapes: vec![],
            sorted_state: SortedColumnState::Empty,
        }
    }

    /// Adds a vertical slice that may be part of a timing mark's shape. If this
    /// slice is adjacent to any existing shapes, it is added to them.
    ///
    /// When scanning the image column-by-column we look for contiguous vertical
    /// slices of black pixels in each column. When we find such a slice that is
    /// approximately the height of a timing mark, we call this method to add it
    /// and either join it to one or more existing shapes or create a new shape
    /// for it.
    ///
    /// # Example
    ///
    /// In the portion of an image shown below, two shapes are found using a
    /// left-to-right scan of each image column.
    ///
    /// ```text
    /// ┌──────────────────────────────────────────────────────────────────────┐
    /// │                                                                      │
    /// │      x=6 slice found, new shape `S` added.                           │
    /// │      ↓                                                               │
    /// │      ↓  x=8 slice found, added to `S` as with x=7.                   │
    /// │      ↓  ↓                                                            │
    /// │      ↓  ↓      Unevenness is ok,  x=33 slice found, last one added   │
    /// │      ↓  ↓      given overlap.     to shape `S2`.                     │
    /// │      ↓  ↓      ↓                  ↓                                  │
    /// │      ↓  ↓      ████               ↓                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ██████████████  ██████████████                                  │
    /// │      ████████        ██████████████                                  │
    /// │       ↑              ↑                                               │
    /// │       ↑              x=20 slice found, no adjacent shapes found,     │
    /// │       ↑              so new shape `S2` added for this slice.         │
    /// │       ↑                                                              │
    /// │       x=7 slice found, finds `S` to the left and adds this           │
    /// │       new slice to the shape.                                        │
    /// │                                                                      │
    /// └──────────────────────────────────────────────────────────────────────┘
    /// ```
    ///
    /// Note that this method supports scanning columns in an arbitrary order,
    /// including an essentially random order, and will stitch shapes together
    /// as they become adjacent.
    pub fn add_slice(&mut self, x: u32, y_range: RangeInclusive<u32>) {
        match &mut self.sorted_state {
            SortedColumnState::Empty => {
                self.shapes.push(TimingMarkShape {
                    x,
                    y_ranges: vec![y_range],
                });
                self.sorted_state = SortedColumnState::Sorted {
                    cur_x: x,
                    prev: vec![],
                    cur: vec![0],
                };
                return;
            }
            SortedColumnState::Sorted { cur_x, prev, cur } => {
                if x < *cur_x {
                    self.sorted_state = SortedColumnState::Unsorted;
                } else {
                    if Some(x) == cur_x.checked_add(1) {
                        cur.sort_unstable();
                        std::mem::swap(prev, cur);
                        cur.clear();
                        *cur_x = x;
                    } else if x > *cur_x {
                        prev.clear();
                        cur.clear();
                        *cur_x = x;
                    }

                    let shape_to_the_left_index = prev.iter().copied().find(|&idx| {
                        let shape = &self.shapes[idx];
                        shape.x + shape.y_ranges.len() as u32 == x
                            && shape
                                .y_ranges
                                .last()
                                .is_some_and(|r| ranges_overlap(r, &y_range))
                    });

                    if let Some(idx) = shape_to_the_left_index {
                        self.shapes[idx].y_ranges.push(y_range);
                        cur.push(idx);
                    } else {
                        let idx = self.shapes.len();
                        self.shapes.push(TimingMarkShape {
                            x,
                            y_ranges: vec![y_range],
                        });
                        cur.push(idx);
                    }
                    return;
                }
            }
            SortedColumnState::Unsorted => {}
        }

        self.add_slice_unsorted(x, y_range);
    }

    fn add_slice_unsorted(&mut self, x: u32, y_range: RangeInclusive<u32>) {
        let shape_to_the_right = self.shapes.iter().find_position(|shape| {
            shape.x == x + 1
                && shape
                    .y_ranges
                    .first()
                    .is_some_and(|r| ranges_overlap(r, &y_range))
        });

        let shape_to_the_left = self.shapes.iter().find_position(|shape| {
            shape.x + shape.y_ranges.len() as u32 == x
                && shape
                    .y_ranges
                    .last()
                    .is_some_and(|r| ranges_overlap(r, &y_range))
        });

        match (shape_to_the_left, shape_to_the_right) {
            (Some((shape_to_the_left_index, _)), Some((shape_to_the_right_index, _))) => {
                let shape_right = self.shapes.remove(shape_to_the_right_index);
                if let Some(shape_left) = self.shapes.get_mut(shape_to_the_left_index) {
                    shape_left.y_ranges.push(y_range);
                    shape_left.y_ranges.extend(shape_right.y_ranges);
                }
            }
            (Some((shape_to_the_left_index, _)), None) => {
                if let Some(shape) = self.shapes.get_mut(shape_to_the_left_index) {
                    shape.y_ranges.push(y_range);
                }
            }
            (None, Some((shape_to_the_right_index, _))) => {
                if let Some(shape) = self.shapes.get_mut(shape_to_the_right_index) {
                    shape.x = x;
                    shape.y_ranges.insert(0, y_range);
                }
            }
            (None, None) => {
                self.shapes.push(TimingMarkShape {
                    x,
                    y_ranges: vec![y_range],
                });
            }
        }
    }

    /// Combines adjacent shapes that are close enough to each other as judged
    /// by the given maximum x gap and maximum y offset. Shapes will only be
    /// combined if the resulting shape is closer to the expected timing mark
    /// width than either of the original shapes.
    pub fn combine_adjacent_shapes(&mut self, max_x_gap: usize, max_y_offset: usize) {
        struct CombinedShape {
            shape: TimingMarkShape,
            medians: Option<(u32, u32)>,
        }

        impl CombinedShape {
            fn medians(&mut self) -> (u32, u32) {
                *self
                    .medians
                    .get_or_insert_with(|| (self.shape.median_top(), self.shape.median_bottom()))
            }
        }

        let mut shapes = vec![];
        std::mem::swap(&mut shapes, &mut self.shapes);
        self.sorted_state = SortedColumnState::Unsorted;

        // Sort shapes by x coordinate to ensure left-to-right processing.
        shapes.sort_by_key(|shape| shape.x);

        let expected_timing_mark_width = self.geometry.timing_mark_width_pixels() as u32;
        let mut combined_shapes: Vec<CombinedShape> = Vec::with_capacity(shapes.len());
        // Indices into `combined_shapes` whose `right()` is still close enough
        // to match the current or any future shape (since `shapes` is sorted by
        // ascending `x`). Preserves ascending index order so tie-breaking matches
        // a full left-to-right scan.
        let mut active_indices: Vec<usize> = Vec::new();

        for shape in shapes {
            let shape_left = shape.left();
            active_indices.retain(|&idx| {
                let s_right = combined_shapes[idx].shape.right();
                shape_left <= s_right
                    || (shape_left.saturating_sub(s_right.saturating_add(1)) as usize) <= max_x_gap
            });

            let mut shape_medians: Option<(u32, u32)> = None;
            let mut best: Option<(usize, u32, u32, u32)> = None;

            for &idx in &active_indices {
                let s = &mut combined_shapes[idx];
                let s_right = s.shape.right();
                if shape_left <= s_right {
                    continue;
                }
                let x_gap = shape_left - s_right - 1;
                if (x_gap as usize) > max_x_gap {
                    continue;
                }

                let (shape_median_top, shape_median_bottom) = *shape_medians
                    .get_or_insert_with(|| (shape.median_top(), shape.median_bottom()));
                let (s_median_top, s_median_bottom) = s.medians();
                let top_offset = shape_median_top.abs_diff(s_median_top);
                let bottom_offset = shape_median_bottom.abs_diff(s_median_bottom);

                if (top_offset as usize) <= max_y_offset && (bottom_offset as usize) <= max_y_offset
                {
                    let is_better = match best {
                        None => true,
                        Some((_, best_x_gap, best_top_offset, best_bottom_offset)) => x_gap
                            .cmp(&best_x_gap)
                            .then_with(|| {
                                (top_offset + bottom_offset)
                                    .cmp(&(best_top_offset + best_bottom_offset))
                            })
                            .is_lt(),
                    };
                    if is_better {
                        best = Some((idx, x_gap, top_offset, bottom_offset));
                    }
                }
            }

            if let Some((left_idx, _, _, _)) = best {
                let left_entry = &mut combined_shapes[left_idx];
                let left_shape = &mut left_entry.shape;
                let merged_shape_width = shape.right() - left_shape.left() + 1;
                let shape_width_error = shape.width().abs_diff(expected_timing_mark_width);
                let left_shape_width_error =
                    left_shape.width().abs_diff(expected_timing_mark_width);
                let merged_shape_width_error =
                    merged_shape_width.abs_diff(expected_timing_mark_width);

                // Only merge if the merged shape is closer to the expected width
                // than either of the existing shapes.
                if merged_shape_width_error < shape_width_error
                    && merged_shape_width_error < left_shape_width_error
                {
                    // Merge shape into left_shape, filling in the gap between the
                    // y_ranges of the two shapes.
                    let gap_start = left_shape.right() + 1;
                    let gap_end = shape.left() - 1;
                    for _ in gap_start..=gap_end {
                        left_shape.y_ranges.push(
                            left_shape
                                .y_ranges
                                .last()
                                .cloned()
                                .expect("there is at least one range"),
                        );
                    }
                    left_shape.y_ranges.extend(shape.y_ranges);
                    left_entry.medians = None;
                    debug_assert_eq!(left_shape.width(), merged_shape_width);
                    continue;
                }
            }

            // No suitable left shape found, just add this shape as-is.
            let idx = combined_shapes.len();
            combined_shapes.push(CombinedShape {
                shape,
                medians: shape_medians,
            });
            active_indices.push(idx);
        }

        self.shapes = combined_shapes.into_iter().map(|c| c.shape).collect();
    }

    /// Destroys the container and extracts the built list of shapes.
    pub fn into_shapes(self) -> Vec<TimingMarkShape> {
        self.shapes
    }
}

/// Allow `ShapeListBuilder` to be used as an iterator directly.
impl IntoIterator for ShapeListBuilder {
    type Item = TimingMarkShape;
    type IntoIter = std::vec::IntoIter<Self::Item>;

    fn into_iter(self) -> Self::IntoIter {
        self.into_shapes().into_iter()
    }
}

/// Determines whether the given ranges share at least one value.
fn ranges_overlap(
    a: impl Borrow<RangeInclusive<u32>>,
    b: impl Borrow<RangeInclusive<u32>>,
) -> bool {
    let a = a.borrow();
    let b = b.borrow();
    a.contains(b.start()) || a.contains(b.end()) || b.contains(a.start()) || b.contains(a.end())
}

#[cfg(test)]
#[allow(clippy::single_range_in_vec_init)]
mod tests {
    use proptest::proptest;

    use crate::ballot_card::PaperInfo;

    use super::*;

    proptest! {
        #[test]
        fn test_ranges_overlap_with_self(n: u32) {
            assert!(ranges_overlap(n..=n, n..=n));
        }

        #[test]
        fn test_ranges_overlap_arguments_are_associative(a: u32, b: u32, c: u32, d: u32) {
            assert_eq!(ranges_overlap(a..=b, c..=d), ranges_overlap(c..=d, a..=b));
        }

        #[test]
        #[allow(clippy::range_minus_one)]
        fn test_ranges_do_not_overlap_with_adjacent_ranges(n: u32) {
            assert!(!ranges_overlap(n..=n, n - 1..=n - 1));
            assert!(!ranges_overlap(n..=n, n + 1..=n + 1));
        }
    }

    #[test]
    fn test_ranges_overlap_one_before_the_other() {
        assert!(!ranges_overlap(0..=2, 3..=5));
        assert!(!ranges_overlap(3..=5, 0..=2));
    }

    #[test]
    fn test_ranges_overlap_one_starts_but_does_not_end_within_the_other() {
        assert!(ranges_overlap(0..=2, 1..=3));
        assert!(ranges_overlap(1..=3, 0..=2));
    }

    #[test]
    fn test_ranges_overlap_one_is_contained_within_the_other() {
        assert!(ranges_overlap(0..=3, 1..=2));
        assert!(ranges_overlap(1..=2, 0..=3));
    }

    #[test]
    fn test_empty_state() {
        assert_eq!(
            ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry()).into_shapes(),
            vec![]
        );
    }

    #[test]
    fn test_single_slice() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=2);
        assert_eq!(
            builder.into_shapes(),
            vec![TimingMarkShape {
                x: 0,
                y_ranges: vec![0..=2]
            }]
        );
    }

    #[test]
    fn test_separate_slices() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=2);
        builder.add_slice(2, 0..=2);
        assert_eq!(
            builder.into_shapes(),
            vec![
                TimingMarkShape {
                    x: 0,
                    y_ranges: vec![0..=2]
                },
                TimingMarkShape {
                    x: 2,
                    y_ranges: vec![0..=2]
                }
            ]
        );
    }

    #[test]
    fn test_multiple_slices_in_one_column() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=2);
        builder.add_slice(0, 6..=9);
        assert_eq!(
            builder.into_shapes(),
            vec![
                TimingMarkShape {
                    x: 0,
                    y_ranges: vec![0..=2]
                },
                TimingMarkShape {
                    x: 0,
                    y_ranges: vec![6..=9]
                }
            ]
        );
    }

    #[test]
    fn test_join_to_left() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=2);
        builder.add_slice(1, 0..=2);
        assert_eq!(
            builder.into_shapes(),
            vec![TimingMarkShape {
                x: 0,
                y_ranges: vec![0..=2, 0..=2]
            },]
        );
    }

    #[test]
    fn test_join_to_right() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(1, 0..=2);
        builder.add_slice(0, 0..=2);
        assert_eq!(
            builder.into_shapes(),
            vec![TimingMarkShape {
                x: 0,
                y_ranges: vec![0..=2, 0..=2]
            },]
        );
    }

    #[test]
    fn test_join_both_sides() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=2);
        builder.add_slice(2, 0..=2);
        builder.add_slice(1, 0..=2);
        assert_eq!(
            builder.into_shapes(),
            vec![TimingMarkShape {
                x: 0,
                y_ranges: vec![0..=2, 0..=2, 0..=2]
            },]
        );
    }

    #[test]
    fn test_combine_adjacent_shapes_no_shapes() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.combine_adjacent_shapes(5, 2);
        assert_eq!(builder.into_shapes(), vec![]);
    }

    #[test]
    fn test_combine_adjacent_shapes_single_shape() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        builder.add_slice(0, 0..=10);
        builder.add_slice(1, 0..=10);
        builder.combine_adjacent_shapes(5, 2);
        assert_eq!(
            builder.into_shapes(),
            vec![TimingMarkShape {
                x: 0,
                y_ranges: vec![0..=10, 0..=10]
            }]
        );
    }

    #[test]
    fn test_combine_adjacent_shapes_two_shapes_too_far_apart_horizontally() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        // Create two shapes with a gap of 6 pixels
        builder.add_slice(0, 0..=10);
        builder.add_slice(7, 0..=10);
        builder.combine_adjacent_shapes(5, 2); // max_x_gap = 5
        // Should not be combined because gap (6) > max_x_gap (5)
        assert_eq!(
            builder.into_shapes(),
            vec![
                TimingMarkShape {
                    x: 0,
                    y_ranges: vec![0..=10]
                },
                TimingMarkShape {
                    x: 7,
                    y_ranges: vec![0..=10]
                }
            ]
        );
    }

    #[test]
    fn test_combine_adjacent_shapes_two_shapes_too_far_apart_vertically() {
        let mut builder = ShapeListBuilder::new(PaperInfo::scanned_letter().compute_geometry());
        // Create two shapes with a small x gap but large y offset
        builder.add_slice(0, 0..=10);
        builder.add_slice(2, 15..=25); // y offset is 5 pixels
        builder.combine_adjacent_shapes(5, 2); // max_y_offset = 2
        // Should not be combined because y offset (5) > max_y_offset (2)
        assert_eq!(
            builder.into_shapes(),
            vec![
                TimingMarkShape {
                    x: 0,
                    y_ranges: vec![0..=10]
                },
                TimingMarkShape {
                    x: 2,
                    y_ranges: vec![15..=25]
                }
            ]
        );
    }

    #[test]
    fn test_combine_adjacent_shapes_combines_when_within_limits() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        // Create two shapes that are close together and will result in a better width
        // Each shape is too narrow on its own
        let shape_width = expected_width / 3;
        for x in 0..shape_width {
            builder.add_slice(x, 0..=10);
        }
        let gap = 2; // Small gap
        for x in (shape_width + gap)..(shape_width * 2 + gap) {
            builder.add_slice(x, 0..=10);
        }

        builder.combine_adjacent_shapes(5, 2);

        // Should be combined into one shape
        let shapes = builder.into_shapes();
        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].x, 0);
        assert_eq!(shapes[0].width(), shape_width * 2 + gap);
    }

    #[test]
    fn test_combine_adjacent_shapes_does_not_combine_when_merged_width_is_worse() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        // Create two shapes that are already close to the expected width
        // Combining them would make the width worse
        for x in 0..expected_width {
            builder.add_slice(x, 0..=10);
        }
        for x in (expected_width + 1)..=(expected_width * 2) {
            builder.add_slice(x, 0..=10);
        }

        builder.combine_adjacent_shapes(5, 2);

        // Should NOT be combined because the merged width would be too large
        let shapes = builder.into_shapes();
        assert_eq!(shapes.len(), 2);
    }

    #[test]
    fn test_combine_adjacent_shapes_fills_gap_between_shapes() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        // Create two narrow shapes with a gap
        let shape_width = expected_width / 3;
        for x in 0..shape_width {
            builder.add_slice(x, 0..=10);
        }
        let gap = 3;
        for x in (shape_width + gap)..(shape_width * 2 + gap) {
            builder.add_slice(x, 1..=11);
        }

        builder.combine_adjacent_shapes(5, 2);

        let shapes = builder.into_shapes();
        assert_eq!(shapes.len(), 1);
        // The gap should be filled with copies of the last y_range from the left shape
        let shape = &shapes[0];
        assert_eq!(shape.width(), shape_width * 2 + gap);
        // Verify the gap was filled with the left shape's last range
        for i in shape_width..(shape_width + gap) {
            assert_eq!(shape.y_ranges[i as usize], 0..=10);
        }
    }

    #[test]
    fn test_combine_adjacent_shapes_processes_left_to_right() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        // Add shapes in reverse order to test that they're sorted
        let shape_width = expected_width / 3;
        for x in (shape_width + 2)..(shape_width * 2 + 2) {
            builder.add_slice(x, 0..=10);
        }
        for x in 0..shape_width {
            builder.add_slice(x, 0..=10);
        }

        builder.combine_adjacent_shapes(5, 2);

        let shapes = builder.into_shapes();
        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].x, 0); // Should start from the leftmost position
    }

    #[test]
    fn test_combine_adjacent_shapes_chooses_closest_shape_by_x_gap() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        let shape_width = expected_width / 4;

        // Create three shapes: far left, middle, right
        for x in 0..shape_width {
            builder.add_slice(x, 0..=10);
        }
        for x in (shape_width + 10)..(shape_width * 2 + 10) {
            builder.add_slice(x, 0..=10);
        }
        for x in (shape_width * 2 + 12)..(shape_width * 3 + 12) {
            builder.add_slice(x, 0..=10);
        }

        builder.combine_adjacent_shapes(15, 2);

        // The right shape should be combined with the middle shape (closer),
        // not the far left shape
        let shapes = builder.into_shapes();
        // The far left and the middle+right should result in 2 shapes if the
        // algorithm correctly chooses the closest match
        assert!(shapes.len() <= 2);
    }

    #[test]
    fn test_combine_adjacent_shapes_with_vertical_alignment_check() {
        let geometry = PaperInfo::scanned_letter().compute_geometry();
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut builder = ShapeListBuilder::new(geometry);

        let shape_width = expected_width / 3;

        // Create two narrow shapes with identical vertical position
        for x in 0..shape_width {
            builder.add_slice(x, 5..=15);
        }
        // Second shape with same vertical alignment
        for x in (shape_width + 2)..(shape_width * 2 + 2) {
            builder.add_slice(x, 5..=15);
        }
        // Third shape with different vertical alignment (but close enough)
        for x in (shape_width * 2 + 4)..(shape_width * 3 + 4) {
            builder.add_slice(x, 6..=16);
        }

        builder.combine_adjacent_shapes(5, 2);

        // All three should combine due to being within vertical tolerance
        let shapes = builder.into_shapes();
        assert!(shapes.len() <= 2); // At least some combination should happen
    }

    /// Reference implementation of the original `ShapeListBuilder` logic,
    /// used to verify the optimized `add_slice` and `combine_adjacent_shapes`
    /// produce identical results on arbitrary inputs.
    #[allow(clippy::too_many_lines)]
    fn reference_build_and_combine(
        geometry: &Geometry,
        slices: &[(u32, RangeInclusive<u32>)],
        max_x_gap: usize,
        max_y_offset: usize,
    ) -> (Vec<TimingMarkShape>, Vec<TimingMarkShape>) {
        let mut shapes: Vec<TimingMarkShape> = vec![];
        for (x, y_range) in slices {
            let x = *x;
            let y_range = y_range.clone();
            let shape_to_the_right = shapes.iter().find_position(|shape| {
                shape.x == x + 1
                    && shape
                        .y_ranges
                        .first()
                        .is_some_and(|r| ranges_overlap(r, &y_range))
            });
            let shape_to_the_left = shapes.iter().find_position(|shape| {
                shape.x + shape.y_ranges.len() as u32 == x
                    && shape
                        .y_ranges
                        .last()
                        .is_some_and(|r| ranges_overlap(r, &y_range))
            });
            match (shape_to_the_left, shape_to_the_right) {
                (Some((left_idx, _)), Some((right_idx, _))) => {
                    let shape_right = shapes.remove(right_idx);
                    if let Some(shape_left) = shapes.get_mut(left_idx) {
                        shape_left.y_ranges.push(y_range);
                        shape_left.y_ranges.extend(shape_right.y_ranges);
                    }
                }
                (Some((left_idx, _)), None) => {
                    if let Some(shape) = shapes.get_mut(left_idx) {
                        shape.y_ranges.push(y_range);
                    }
                }
                (None, Some((right_idx, _))) => {
                    if let Some(shape) = shapes.get_mut(right_idx) {
                        shape.x = x;
                        shape.y_ranges.insert(0, y_range);
                    }
                }
                (None, None) => {
                    shapes.push(TimingMarkShape {
                        x,
                        y_ranges: vec![y_range],
                    });
                }
            }
        }
        let before_combine = shapes.clone();

        shapes.sort_by_key(|shape| shape.x);
        let expected_width = geometry.timing_mark_width_pixels() as u32;
        let mut combined_shapes: Vec<TimingMarkShape> = vec![];
        for shape in shapes {
            let shape_median_top = shape.median_top();
            let shape_median_bottom = shape.median_bottom();
            if let Some(left_shape) = combined_shapes
                .iter_mut()
                .filter_map(|s| {
                    let x_gap = shape.left().saturating_sub(s.right() + 1);
                    let top_offset = shape_median_top.abs_diff(s.median_top());
                    let bottom_offset = shape_median_bottom.abs_diff(s.median_bottom());
                    if shape.left() > s.right()
                        && (x_gap as usize) <= max_x_gap
                        && (top_offset as usize) <= max_y_offset
                        && (bottom_offset as usize) <= max_y_offset
                    {
                        Some((s, x_gap, top_offset, bottom_offset))
                    } else {
                        None
                    }
                })
                .min_by(
                    |(_, a_x_gap, a_top_offset, a_bottom_offset),
                     (_, b_x_gap, b_top_offset, b_bottom_offset)| {
                        a_x_gap.cmp(b_x_gap).then_with(|| {
                            (a_top_offset + a_bottom_offset).cmp(&(b_top_offset + b_bottom_offset))
                        })
                    },
                )
                .map(|(s, _, _, _)| s)
            {
                let merged_shape_width = shape.right() - left_shape.left() + 1;
                let shape_width_error = shape.width().abs_diff(expected_width);
                let left_shape_width_error = left_shape.width().abs_diff(expected_width);
                let merged_shape_width_error = merged_shape_width.abs_diff(expected_width);
                if merged_shape_width_error < shape_width_error
                    && merged_shape_width_error < left_shape_width_error
                {
                    let gap_start = left_shape.right() + 1;
                    let gap_end = shape.left() - 1;
                    for _ in gap_start..=gap_end {
                        left_shape.y_ranges.push(
                            left_shape
                                .y_ranges
                                .last()
                                .cloned()
                                .expect("there is at least one range"),
                        );
                    }
                    left_shape.y_ranges.extend(shape.y_ranges);
                    continue;
                }
            }
            combined_shapes.push(shape);
        }

        (before_combine, combined_shapes)
    }

    proptest! {
        #[test]
        fn test_sorted_add_slice_and_combine_match_reference(
            raw_slices in proptest::collection::vec((0u32..40, 0u32..30, 1u32..15), 0..120),
            max_x_gap in 0usize..8,
            max_y_offset in 0usize..6,
        ) {
            let mut slices: Vec<(u32, RangeInclusive<u32>)> = raw_slices
                .into_iter()
                .map(|(x, y, h)| (x, y..=(y + h)))
                .collect();
            slices.sort_unstable_by_key(|(x, range)| (*x, *range.start()));

            let geometry = PaperInfo::scanned_letter().compute_geometry();
            let (expected_before, expected_after) =
                reference_build_and_combine(&geometry, &slices, max_x_gap, max_y_offset);

            let mut builder = ShapeListBuilder::new(geometry);
            for (x, range) in &slices {
                builder.add_slice(*x, range.clone());
            }
            assert_eq!(builder.shapes, expected_before);

            builder.combine_adjacent_shapes(max_x_gap, max_y_offset);
            assert_eq!(builder.into_shapes(), expected_after);
        }

        #[test]
        fn test_unsorted_add_slice_and_combine_match_reference(
            raw_slices in proptest::collection::vec((0u32..30, 0u32..25, 1u32..12), 0..80),
            max_x_gap in 0usize..8,
            max_y_offset in 0usize..6,
        ) {
            let slices: Vec<(u32, RangeInclusive<u32>)> = raw_slices
                .into_iter()
                .map(|(x, y, h)| (x, y..=(y + h)))
                .collect();

            let geometry = PaperInfo::scanned_letter().compute_geometry();
            let (expected_before, expected_after) =
                reference_build_and_combine(&geometry, &slices, max_x_gap, max_y_offset);

            let mut builder = ShapeListBuilder::new(geometry);
            for (x, range) in &slices {
                builder.add_slice(*x, range.clone());
            }
            assert_eq!(builder.shapes, expected_before);

            builder.combine_adjacent_shapes(max_x_gap, max_y_offset);
            assert_eq!(builder.into_shapes(), expected_after);
        }
    }
}
