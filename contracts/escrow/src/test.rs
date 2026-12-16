extern crate std;
use super::*;
use proptest::prelude::*;
use soroban_sdk::testutils::storage::Persistent as _;
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{IntoVal, Val, Vec};
use std::vec::Vec as StdVec;

const START: i128 = 10_000_000_000;
const TIMEOUT: u64 = 3600;

struct T<'a> {
    e: Env,
    c: EscrowClient<'a>,
    tok: TokenClient<'a>,
    user: Address,
    lp: Address,
    treasury: Address,
    admin: Address,
}

fn setup_with<'a>(fee_bps: u32) -> T<'a> {
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let issuer = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(issuer);
    let tok = TokenClient::new(&e, &sac.address());
    let user = Address::generate(&e);
    let lp = Address::generate(&e);
    let treasury = Address::generate(&e);
    StellarAssetClient::new(&e, &sac.address()).mint(&user, &START);
    let id = e.register(
        Escrow,
        (&admin, &sac.address(), &treasury, fee_bps, TIMEOUT),
    );
    let c = EscrowClient::new(&e, &id);
    T {
        e,
        c,
        tok,
        user,
        lp,
        treasury,
        admin,
    }
}

fn setup<'a>() -> T<'a> {
    setup_with(50) // 0.5%
}

fn r(e: &Env) -> BytesN<32> {
    BytesN::from_array(e, &[9; 32])
}

fn signers(e: &Env) -> StdVec<Address> {
    e.auths().into_iter().map(|(a, _)| a).collect()
}

fn warp(e: &Env, secs: u64) {
    e.ledger().with_mut(|l| l.timestamp += secs);
}

#[test]
fn happy_path_pays_lp_minus_fee() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &100_0000000, &r(&t.e));
    assert_eq!(t.tok.balance(&t.c.address), 100_0000000);
    t.c.mark_paid(&id);
    t.c.release(&id);
    assert_eq!(t.tok.balance(&t.lp), 99_5000000);
    assert_eq!(t.tok.balance(&t.treasury), 5000000);
    assert_eq!(t.tok.balance(&t.c.address), 0);
    assert_eq!(t.c.order(&id).state, State::Released);
}

#[test]
fn refund_after_deadline_when_unpaid() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    assert_eq!(t.c.try_refund(&id), Err(Ok(Error::TooEarly.into())));
    warp(&t.e, TIMEOUT + 1);
    t.c.refund(&id);
    assert_eq!(t.tok.balance(&t.user), START);
    assert_eq!(t.c.try_release(&id), Err(Ok(Error::WrongState.into())));
}

#[test]
fn no_refund_once_lp_marked_paid() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    t.c.mark_paid(&id);
    warp(&t.e, 2 * TIMEOUT);
    assert_eq!(t.c.try_refund(&id), Err(Ok(Error::WrongState.into())));
}

#[test]
fn deadline_edges() {
    let t = setup();
    let a = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    let b = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    warp(&t.e, TIMEOUT); // exactly at the deadline
    assert_eq!(t.c.try_refund(&a), Err(Ok(Error::TooEarly.into())));
    t.c.mark_paid(&a);
    warp(&t.e, 1); // one second past
    assert_eq!(t.c.try_mark_paid(&b), Err(Ok(Error::TooLate.into())));
    t.c.refund(&b);
}

#[test]
fn admin_resolves_disputes_both_ways() {
    let t = setup();
    let a = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    let b = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    assert_eq!(
        t.c.try_resolve(&a, &true),
        Err(Ok(Error::WrongState.into()))
    );
    t.c.mark_paid(&a);
    t.c.mark_paid(&b);
    t.c.resolve(&a, &true);
    t.c.resolve(&b, &false);
    assert_eq!(t.tok.balance(&t.lp), 9_9500000);
    assert_eq!(t.tok.balance(&t.user), START - 10_0000000);
}

#[test]
fn rejects_bad_input() {
    let t = setup();
    assert_eq!(
        t.c.try_open(&t.user, &t.lp, &0, &r(&t.e)),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(
        t.c.try_open(&t.user, &t.lp, &-5, &r(&t.e)),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(
        t.c.try_open(&t.user, &t.user, &10, &r(&t.e)),
        Err(Ok(Error::SameParty.into()))
    );
    assert_eq!(
        t.c.try_open(&t.user, &t.lp, &i128::MAX, &r(&t.e)),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(t.c.try_order(&42), Err(Ok(Error::NotFound.into())));
}

#[test]
#[should_panic]
fn constructor_rejects_high_fee() {
    let _ = setup_with(MAX_FEE_BPS + 1);
}

#[test]
fn each_state_change_needs_the_right_signer() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    assert_eq!(signers(&t.e), std::slice::from_ref(&t.user));
    t.c.mark_paid(&id);
    assert_eq!(signers(&t.e), std::slice::from_ref(&t.lp));
    t.c.release(&id);
    assert_eq!(signers(&t.e), std::slice::from_ref(&t.user));

    let d = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    t.c.mark_paid(&d);
    t.c.resolve(&d, &false);
    assert_eq!(signers(&t.e), std::slice::from_ref(&t.admin));

    let x = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    warp(&t.e, TIMEOUT + 1);
    t.c.refund(&x); // permissionless, money only goes back to the user
    assert!(signers(&t.e).is_empty());
}

// Signs only as `who` for `func`, so any other required signer fails.
fn sign_as(t: &T, who: &Address, func: &str, args: Vec<Val>) {
    t.e.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke {
            contract: &t.c.address,
            fn_name: func,
            args,
            sub_invokes: &[],
        },
    }]);
}

#[test]
fn wrong_signers_are_refused() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));

    sign_as(&t, &t.user, "mark_paid", (id,).into_val(&t.e));
    assert!(t.c.try_mark_paid(&id).is_err());

    sign_as(&t, &t.lp, "release", (id,).into_val(&t.e));
    assert!(t.c.try_release(&id).is_err());

    t.e.mock_all_auths();
    t.c.mark_paid(&id);
    sign_as(&t, &t.lp, "resolve", (id, true).into_val(&t.e));
    assert!(t.c.try_resolve(&id, &true).is_err());
    sign_as(&t, &t.user, "resolve", (id, false).into_val(&t.e));
    assert!(t.c.try_resolve(&id, &false).is_err());

    assert_eq!(t.c.order(&id).state, State::Paid);
    assert_eq!(t.tok.balance(&t.c.address), 10_0000000);
}

#[test]
fn fee_rounds_up_and_never_exceeds_amount() {
    assert_eq!(fee_for(1, 50), Some(1));
    assert_eq!(fee_for(200, 50), Some(1));
    assert_eq!(fee_for(201, 50), Some(2));
    assert_eq!(fee_for(1_000, 0), Some(0));
    assert_eq!(fee_for(i128::MAX, 2), None);
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn fee_bounds(amount in 1i128..=1_000_000_000_000_000, bps in 0u32..=MAX_FEE_BPS) {
        let fee = fee_for(amount, bps).unwrap();
        prop_assert!(fee >= 0 && fee <= amount);
        prop_assert!(fee * 10_000 >= amount * bps as i128);
        prop_assert!(fee * 10_000 < amount * bps as i128 + 10_000);
    }
}

#[derive(Clone, Debug)]
enum Op {
    Open(i128),
    MarkPaid(usize),
    Release(usize),
    Refund(usize),
    Resolve(usize, bool),
    Warp(u64),
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (1i128..=50_0000000).prop_map(Op::Open),
        (0usize..6).prop_map(Op::MarkPaid),
        (0usize..6).prop_map(Op::Release),
        (0usize..6).prop_map(Op::Refund),
        ((0usize..6), any::<bool>()).prop_map(|(i, b)| Op::Resolve(i, b)),
        prop_oneof![Just(TIMEOUT), Just(1u64), 0u64..2 * TIMEOUT].prop_map(Op::Warp),
    ]
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum M {
    Locked,
    Paid,
    Released,
    Refunded,
}

struct Model {
    orders: StdVec<(i128, i128, u64, M)>, // amount, fee, deadline, state
    now: u64,
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    // Random call sequences: outcomes match a simple model, no order settles twice,
    // and no token is created or lost.
    #[test]
    fn random_sequences_keep_invariants(bps in 0u32..=MAX_FEE_BPS, ops in prop::collection::vec(op(), 1..40)) {
        let t = setup_with(bps);
        let mut m = Model { orders: StdVec::new(), now: t.e.ledger().timestamp() };
        let mut paid_out = (0i128, 0i128, 0i128); // lp, treasury, refunded

        for o in ops {
            match o {
                Op::Open(amount) => {
                    let id = t.c.open(&t.user, &t.lp, &amount, &r(&t.e));
                    prop_assert_eq!(id as usize, m.orders.len());
                    m.orders.push((amount, fee_for(amount, bps).unwrap(), m.now + TIMEOUT, M::Locked));
                }
                Op::MarkPaid(i) => {
                    let ok = t.c.try_mark_paid(&(i as u64)).is_ok();
                    let expect = matches!(m.orders.get(i), Some(o) if o.3 == M::Locked && m.now <= o.2);
                    prop_assert_eq!(ok, expect);
                    if ok { m.orders[i].3 = M::Paid; }
                }
                Op::Release(i) => {
                    let ok = t.c.try_release(&(i as u64)).is_ok();
                    let expect = matches!(m.orders.get(i), Some(o) if matches!(o.3, M::Locked | M::Paid));
                    prop_assert_eq!(ok, expect);
                    if ok {
                        let o = &mut m.orders[i];
                        o.3 = M::Released;
                        paid_out.0 += o.0 - o.1;
                        paid_out.1 += o.1;
                    }
                }
                Op::Refund(i) => {
                    let ok = t.c.try_refund(&(i as u64)).is_ok();
                    let expect = matches!(m.orders.get(i), Some(o) if o.3 == M::Locked && m.now > o.2);
                    prop_assert_eq!(ok, expect);
                    if ok {
                        m.orders[i].3 = M::Refunded;
                        paid_out.2 += m.orders[i].0;
                    }
                }
                Op::Resolve(i, to_lp) => {
                    let ok = t.c.try_resolve(&(i as u64), &to_lp).is_ok();
                    let expect = matches!(m.orders.get(i), Some(o) if o.3 == M::Paid);
                    prop_assert_eq!(ok, expect);
                    if ok {
                        let o = &mut m.orders[i];
                        if to_lp {
                            o.3 = M::Released;
                            paid_out.0 += o.0 - o.1;
                            paid_out.1 += o.1;
                        } else {
                            o.3 = M::Refunded;
                            paid_out.2 += o.0;
                        }
                    }
                }
                Op::Warp(s) => {
                    warp(&t.e, s);
                    m.now += s;
                }
            }

            let held: i128 = m.orders.iter().filter(|o| matches!(o.3, M::Locked | M::Paid)).map(|o| o.0).sum();
            let opened: i128 = m.orders.iter().map(|o| o.0).sum();
            prop_assert_eq!(t.tok.balance(&t.c.address), held);
            prop_assert_eq!(t.tok.balance(&t.lp), paid_out.0);
            prop_assert_eq!(t.tok.balance(&t.treasury), paid_out.1);
            prop_assert_eq!(t.tok.balance(&t.user), START - opened + paid_out.2);
            prop_assert_eq!(
                t.tok.balance(&t.user) + t.tok.balance(&t.lp) + t.tok.balance(&t.treasury) + t.tok.balance(&t.c.address),
                START
            );
        }
    }
}

#[test]
fn orders_outlive_the_longest_timeout() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    let ttl = t.e.as_contract(&t.c.address, || {
        t.e.storage().persistent().get_ttl(&Key::Order(id))
    });
    assert!(ttl >= ORDER_TTL);
    assert!(
        u64::from(ORDER_TTL) * 5 > 7 * 24 * 3600,
        "covers a 7-day timeout at 5s ledgers"
    );
}
