/-!
# Longest-path lower bound (Theorem T2, M6)

Machine-checked in pure Lean 4 core (no Mathlib). Paper proof: `docs/chung-minh.md`, section 3.

A schedule `s : Fin n → Nat` is valid when it strictly increases along every prerequisite edge.
If a directed path with `L` vertices ends at `v`, then `L - 1 ≤ s v`. Hence a schedule whose terms
are numbered `1, …, T` satisfies `ℓ ≤ T`, where `ℓ` is the number of vertices of a longest path.

Only the lower bound is formalized here, not the fact that `ℓ` terms are enough.
-/

namespace CurriPath

/-- A valid schedule puts every course strictly after each of its prerequisites. -/
def ValidSchedule {n : Nat} (G : Fin n → Fin n → Bool) (s : Fin n → Nat) : Prop :=
  ∀ u v : Fin n, G u v = true → s u < s v

/-- `PathTo G L v`: some directed path in `G` has exactly `L` vertices and ends at `v`. -/
inductive PathTo {n : Nat} (G : Fin n → Fin n → Bool) : Nat → Fin n → Prop where
  | single (v : Fin n) : PathTo G 1 v
  | snoc {L : Nat} {u v : Fin n} (hp : PathTo G L u) (h : G u v = true) : PathTo G (L + 1) v

/-- `l` is the number of vertices of a longest directed path in `G`. -/
def IsLongestPath {n : Nat} (G : Fin n → Fin n → Bool) (l : Nat) : Prop :=
  (∃ v : Fin n, PathTo G l v) ∧ ∀ (L : Nat) (v : Fin n), PathTo G L v → L ≤ l

/-- If every term is at least `b`, a path with `L` vertices forces `b + L ≤ s v + 1` at its end. -/
theorem add_le_of_pathTo {n : Nat} {G : Fin n → Fin n → Bool} {s : Fin n → Nat} {b : Nat}
    (hs : ValidSchedule G s) (hb : ∀ v : Fin n, b ≤ s v)
    {L : Nat} {v : Fin n} (hp : PathTo G L v) : b + L ≤ s v + 1 := by
  induction hp with
  | single v => exact Nat.succ_le_succ (hb v)
  | snoc _ h ih => exact Nat.succ_le_succ (Nat.le_trans ih (hs _ _ h))

/-- Theorem T2 (lower bound): if a path with `L` vertices ends at `v`, then `s v ≥ L - 1`. -/
theorem longestPath_lower_bound {n : Nat} (G : Fin n → Fin n → Bool) (s : Fin n → Nat)
    (hs : ∀ u v : Fin n, G u v = true → s u < s v)
    {L : Nat} {v : Fin n} (hp : PathTo G L v) : s v ≥ L - 1 := by
  have h : 0 + L ≤ s v + 1 := add_le_of_pathTo hs (fun _ => Nat.zero_le _) hp
  rw [Nat.zero_add] at h
  exact Nat.sub_le_of_le_add h

/-- With terms numbered from 1, a path with `L` vertices ending at `v` forces `L ≤ s v`. -/
theorem le_term_of_pathTo {n : Nat} {G : Fin n → Fin n → Bool} {s : Fin n → Nat}
    (hs : ValidSchedule G s) (h1 : ∀ v : Fin n, 1 ≤ s v)
    {L : Nat} {v : Fin n} (hp : PathTo G L v) : L ≤ s v := by
  have h : 1 + L ≤ s v + 1 := add_le_of_pathTo hs h1 hp
  rw [Nat.add_comm] at h
  exact Nat.le_of_succ_le_succ h

/-- Corollary: every valid schedule using terms `1, …, T` has `T ≥ ℓ`. -/
theorem longestPath_le_length {n : Nat} (G : Fin n → Fin n → Bool) (s : Fin n → Nat) {l T : Nat}
    (hs : ValidSchedule G s) (h1 : ∀ v : Fin n, 1 ≤ s v) (hT : ∀ v : Fin n, s v ≤ T)
    (hl : IsLongestPath G l) : l ≤ T :=
  match hl.1 with
  | ⟨v, hp⟩ => Nat.le_trans (le_term_of_pathTo hs h1 hp) (hT v)

end CurriPath
