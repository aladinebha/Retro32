//! Seeded pseudo-random numbers: PCG-XSH-RR 64/32 ("pcg32", M. E. O'Neill,
//! <https://www.pcg-random.org>). Integer-only, so the sequence is identical
//! on every platform. The world owns one generator, seeded from
//! `settings.simulation.seed`, and its state is part of the state hash.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pcg32 {
    state: u64,
    inc: u64,
}

const MULTIPLIER: u64 = 6_364_136_223_846_793_005;
/// Stream selector used for world generators ("r32").
pub const WORLD_STREAM: u64 = 0x0072_3332;

impl Pcg32 {
    /// Same seeding procedure as the reference `pcg32_srandom_r`.
    pub fn new(seed: u64, stream: u64) -> Pcg32 {
        let mut r = Pcg32 {
            state: 0,
            inc: (stream << 1) | 1,
        };
        r.next_u32();
        r.state = r.state.wrapping_add(seed);
        r.next_u32();
        r
    }

    pub fn next_u32(&mut self) -> u32 {
        let old = self.state;
        self.state = old.wrapping_mul(MULTIPLIER).wrapping_add(self.inc);
        let xorshifted = (((old >> 18) ^ old) >> 27) as u32;
        let rot = (old >> 59) as u32;
        xorshifted.rotate_right(rot)
    }

    /// Uniform in `[0, 1)` with 24 bits of precision.
    pub fn next_f32(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 * (1.0 / 16_777_216.0)
    }

    /// Uniform integer in `[0, bound)` without modulo bias; 0 when `bound` is 0.
    pub fn below(&mut self, bound: u32) -> u32 {
        if bound == 0 {
            return 0;
        }
        let threshold = bound.wrapping_neg() % bound;
        loop {
            let r = self.next_u32();
            if r >= threshold {
                return r % bound;
            }
        }
    }

    /// Mixes a value into the state, so that the sequence goes on another way.
    /// Values that are close together give sequences that have nothing in
    /// common: the value goes through the finaliser of splitmix64 first.
    pub fn stir(&mut self, value: u64) {
        let mut z = value.wrapping_add(0x9e37_79b9_7f4a_7c15);
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        self.state = self.state.wrapping_add(z ^ (z >> 31));
        self.next_u32();
    }

    /// Raw state for hashing and replays.
    pub fn state(&self) -> (u64, u64) {
        (self.state, self.inc)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec::Vec;

    #[test]
    fn matches_reference_vectors() {
        // pcg32-demo output for pcg32_srandom_r(&rng, 42, 54).
        let mut r = Pcg32::new(42, 54);
        let got: [u32; 6] = core::array::from_fn(|_| r.next_u32());
        assert_eq!(
            got,
            [
                0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e
            ]
        );
    }

    #[test]
    fn stirring_makes_neighbouring_values_go_their_own_ways() {
        // The same value gives the same sequence, and of 2,000 neighbours no
        // two roll the same ten dice.
        let dice = |value: u64| {
            let mut r = Pcg32::new(7, WORLD_STREAM);
            r.stir(value);
            core::array::from_fn::<u32, 10, _>(|_| r.below(6))
        };
        assert_eq!(dice(5), dice(5));
        let mut seen: Vec<[u32; 10]> = (0..2_000).map(dice).collect();
        // Numbers as scripts give them: the bits of floats.
        seen.extend((1..2_000).map(|n| dice(f64::from(n).to_bits())));
        seen.sort_unstable();
        let all = seen.len();
        seen.dedup();
        assert!(
            all - seen.len() <= 2,
            "{} of {all} are doubles",
            all - seen.len()
        );
        // The first die is not a pattern of the value: each number comes about
        // as often as the others.
        for face in 0..6 {
            let n = (0..6_000).filter(|&v| dice(v)[0] == face).count();
            assert!((850..=1_150).contains(&n), "{face} came {n} times");
        }
    }

    #[test]
    fn floats_and_bounds_stay_in_range() {
        let mut r = Pcg32::new(7, WORLD_STREAM);
        for _ in 0..10_000 {
            let f = r.next_f32();
            assert!((0.0..1.0).contains(&f));
            assert!(r.below(6) < 6);
        }
        assert_eq!(r.below(0), 0);
        assert_eq!(r.below(1), 0);
    }
}
