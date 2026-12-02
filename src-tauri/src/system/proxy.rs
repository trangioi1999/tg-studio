//! The network proxy agents go through (Cài đặt › Mạng). Off by default: agents connect as
//! they do when run from a terminal.
use crate::agents::adapters::AgentKind;

/// The proxy variables for the processes of one spawn.
#[derive(Debug, Clone, Default)]
pub struct ProxyEnv { vars: Vec<(String, String)>, agents: Vec<AgentKind> }

impl ProxyEnv {
    pub fn off() -> Self { Self::default() }

    /// The variables this agent gets; nothing when the proxy is off or not for it.
    pub fn for_agent(&self, agent: AgentKind) -> Vec<(String, String)> {
        if self.agents.contains(&agent) { self.vars.clone() } else { vec![] }
    }
}

/// The proxy as saved; filled in with the network settings.
pub fn current(_store: &crate::store::Store) -> ProxyEnv { ProxyEnv::off() }
