extern crate std;
use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};

struct T<'a> {
    e: Env,
    c: EscrowClient<'a>,
    tok: TokenClient<'a>,
    user: Address,
    lp: Address,
    treasury: Address,
    admin: Address,
}

fn setup<'a>() -> T<'a> {
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let issuer = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(issuer);
    let tok = TokenClient::new(&e, &sac.address());
    let user = Address::generate(&e);
    let lp = Address::generate(&e);
    let treasury = Address::generate(&e);
    StellarAssetClient::new(&e, &sac.address()).mint(&user, &10_000_000_000);
    let id = e.register(Escrow, ());
    let c = EscrowClient::new(&e, &id);
    c.init(&admin, &sac.address(), &treasury, &50, &3600); // 0.5%, 1 hour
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

fn r(e: &Env) -> BytesN<32> {
    BytesN::from_array(e, &[9; 32])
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
    t.e.ledger().with_mut(|l| l.timestamp += 3601);
    t.c.refund(&id);
    assert_eq!(t.tok.balance(&t.user), 10_000_000_000);
    assert_eq!(t.c.try_release(&id), Err(Ok(Error::WrongState.into())));
}

#[test]
fn no_refund_once_lp_marked_paid() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    t.c.mark_paid(&id);
    t.e.ledger().with_mut(|l| l.timestamp += 7200);
    assert_eq!(t.c.try_refund(&id), Err(Ok(Error::WrongState.into())));
}

#[test]
fn lp_cannot_mark_paid_after_deadline() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    t.e.ledger().with_mut(|l| l.timestamp += 3601);
    assert_eq!(t.c.try_mark_paid(&id), Err(Ok(Error::TooLate.into())));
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
    assert_eq!(t.tok.balance(&t.user), 990_0000000);
    let _ = &t.admin;
}

#[test]
fn rejects_bad_input() {
    let t = setup();
    assert_eq!(
        t.c.try_open(&t.user, &t.lp, &0, &r(&t.e)),
        Err(Ok(Error::BadAmount.into()))
    );
    assert_eq!(t.c.try_order(&42), Err(Ok(Error::NotFound.into())));
    assert_eq!(
        t.c.try_init(&t.admin, &t.tok.address, &t.treasury, &50, &3600),
        Err(Ok(Error::AlreadyInitialized.into()))
    );
}

#[test]
fn release_needs_the_users_signature() {
    let t = setup();
    let id = t.c.open(&t.user, &t.lp, &10_0000000, &r(&t.e));
    t.c.release(&id);
    let auths = t.e.auths();
    assert_eq!(auths.last().unwrap().0, t.user);
}
