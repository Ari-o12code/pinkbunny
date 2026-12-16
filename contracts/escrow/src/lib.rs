//! P2P cash-out escrow: user locks USDC, LP pays off-chain, user releases.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    BadAmount = 3,
    BadFee = 4,
    NotFound = 5,
    WrongState = 6,
    TooEarly = 7,
    TooLate = 8,
    SameParty = 9,
    BadTimeout = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum State {
    Locked,
    Paid,
    Released,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub user: Address,
    pub lp: Address,
    pub amount: i128,
    pub fee: i128,
    /// Hash of the off-chain payout details, never the details.
    pub payout_ref: BytesN<32>,
    pub deadline: u64,
    pub state: State,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
    pub treasury: Address,
    pub fee_bps: u32,
    pub timeout_secs: u64,
}

#[contracttype]
enum Key {
    Config,
    NextId,
    Order(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Opened {
    #[topic]
    pub id: u64,
    pub user: Address,
    pub lp: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settled {
    #[topic]
    pub id: u64,
    pub state: State,
}

const MAX_FEE_BPS: u32 = 500; // 5% hard ceiling
const MIN_TIMEOUT: u64 = 60;
const MAX_TIMEOUT: u64 = 7 * 24 * 3600;
const DAY_LEDGERS: u32 = 17_280;
/// Orders stay live past the longest timeout plus a day to settle. Users pay rent only for their own order.
const ORDER_TTL: u32 = 8 * DAY_LEDGERS;

#[contract]
pub struct Escrow;

fn config(e: &Env) -> Config {
    e.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(e, Error::NotInitialized))
}

fn load(e: &Env, id: u64) -> Order {
    e.storage()
        .persistent()
        .get(&Key::Order(id))
        .unwrap_or_else(|| panic_with_error!(e, Error::NotFound))
}

fn save(e: &Env, id: u64, o: &Order) {
    e.storage().persistent().set(&Key::Order(id), o);
    e.storage()
        .persistent()
        .extend_ttl(&Key::Order(id), ORDER_TTL, ORDER_TTL);
}

/// Fee rounded up, so splitting an order cannot dodge it.
pub fn fee_for(amount: i128, fee_bps: u32) -> Option<i128> {
    let n = amount.checked_mul(fee_bps as i128)?;
    Some((n + 9_999) / 10_000)
}

fn pay_out(e: &Env, c: &Config, o: &Order) {
    let t = token::Client::new(e, &c.token);
    let me = e.current_contract_address();
    t.transfer(&me, &o.lp, &(o.amount - o.fee));
    if o.fee > 0 {
        t.transfer(&me, &c.treasury, &o.fee);
    }
}

#[contractimpl]
impl Escrow {
    /// Config is set at deploy, so no one can claim the contract first.
    pub fn __constructor(
        e: Env,
        admin: Address,
        token: Address,
        treasury: Address,
        fee_bps: u32,
        timeout_secs: u64,
    ) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&e, Error::BadFee);
        }
        if !(MIN_TIMEOUT..=MAX_TIMEOUT).contains(&timeout_secs) {
            panic_with_error!(&e, Error::BadTimeout);
        }
        e.storage().instance().set(
            &Key::Config,
            &Config {
                admin,
                token,
                treasury,
                fee_bps,
                timeout_secs,
            },
        );
        e.storage().instance().set(&Key::NextId, &0u64);
    }

    pub fn config(e: Env) -> Config {
        config(&e)
    }

    /// User locks `amount` (token base units) for `lp`. Returns the order id.
    pub fn open(e: Env, user: Address, lp: Address, amount: i128, payout_ref: BytesN<32>) -> u64 {
        user.require_auth();
        let c = config(&e);
        if amount <= 0 {
            panic_with_error!(&e, Error::BadAmount);
        }
        if user == lp {
            panic_with_error!(&e, Error::SameParty);
        }
        let fee =
            fee_for(amount, c.fee_bps).unwrap_or_else(|| panic_with_error!(&e, Error::BadAmount));
        token::Client::new(&e, &c.token).transfer(&user, e.current_contract_address(), &amount);
        let id: u64 = e.storage().instance().get(&Key::NextId).unwrap_or(0);
        e.storage().instance().set(&Key::NextId, &(id + 1));
        let deadline = e.ledger().timestamp() + c.timeout_secs;
        let o = Order {
            user,
            lp,
            amount,
            fee,
            payout_ref,
            deadline,
            state: State::Locked,
        };
        save(&e, id, &o);
        Opened {
            id,
            user: o.user.clone(),
            lp: o.lp.clone(),
            amount,
        }
        .publish(&e);
        id
    }

    /// LP says the fiat has been sent. Only before the deadline.
    pub fn mark_paid(e: Env, id: u64) {
        let mut o = load(&e, id);
        o.lp.require_auth();
        if o.state != State::Locked {
            panic_with_error!(&e, Error::WrongState);
        }
        if e.ledger().timestamp() > o.deadline {
            panic_with_error!(&e, Error::TooLate);
        }
        o.state = State::Paid;
        save(&e, id, &o);
        Settled {
            id,
            state: State::Paid,
        }
        .publish(&e);
    }

    /// User confirms the money arrived: USDC goes to the LP, fee to treasury.
    pub fn release(e: Env, id: u64) {
        let mut o = load(&e, id);
        o.user.require_auth();
        if o.state != State::Locked && o.state != State::Paid {
            panic_with_error!(&e, Error::WrongState);
        }
        let c = config(&e);
        o.state = State::Released;
        save(&e, id, &o);
        pay_out(&e, &c, &o);
        Settled {
            id,
            state: State::Released,
        }
        .publish(&e);
    }

    /// Anyone may trigger a refund once an unpaid order passes its deadline.
    pub fn refund(e: Env, id: u64) {
        let mut o = load(&e, id);
        if o.state != State::Locked {
            panic_with_error!(&e, Error::WrongState);
        }
        if e.ledger().timestamp() <= o.deadline {
            panic_with_error!(&e, Error::TooEarly);
        }
        let c = config(&e);
        o.state = State::Refunded;
        save(&e, id, &o);
        token::Client::new(&e, &c.token).transfer(
            &e.current_contract_address(),
            &o.user,
            &o.amount,
        );
        Settled {
            id,
            state: State::Refunded,
        }
        .publish(&e);
    }

    /// Admin settles a paid order the user has not confirmed.
    pub fn resolve(e: Env, id: u64, to_lp: bool) {
        let c = config(&e);
        c.admin.require_auth();
        let mut o = load(&e, id);
        if o.state != State::Paid {
            panic_with_error!(&e, Error::WrongState);
        }
        if to_lp {
            o.state = State::Released;
            save(&e, id, &o);
            pay_out(&e, &c, &o);
        } else {
            o.state = State::Refunded;
            save(&e, id, &o);
            token::Client::new(&e, &c.token).transfer(
                &e.current_contract_address(),
                &o.user,
                &o.amount,
            );
        }
        Settled {
            id,
            state: o.state.clone(),
        }
        .publish(&e);
    }

    pub fn order(e: Env, id: u64) -> Order {
        load(&e, id)
    }
}

#[cfg(test)]
mod test;
