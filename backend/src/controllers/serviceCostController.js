const GlobalSetting = require('../models/GlobalSetting');
const cache = require('../utils/cache');

const SERVICE_COSTS_KEY = 'serviceCosts';
const CACHE_KEY = 'service-costs:all';

const DEFAULT_COSTS = {
  perReelCost: 500,
  perPostCost: 300,
  perShootCost: 1500,
};

const toNonNegativeNumber = (val, fallback = 0) => {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
};

const normalizeCostsPayload = (raw = {}) => {
  const source = raw.perUnitRates ? { ...raw.perUnitRates, ...raw } : raw;
  return {
    perReelCost: toNonNegativeNumber(source.perReelCost, DEFAULT_COSTS.perReelCost),
    perPostCost: toNonNegativeNumber(source.perPostCost, DEFAULT_COSTS.perPostCost),
    perShootCost: toNonNegativeNumber(source.perShootCost, DEFAULT_COSTS.perShootCost),
  };
};

// GET /api/service-costs
exports.getServiceCosts = async (req, res) => {
  try {
    const data = await cache.fetchOrCompute(CACHE_KEY, async () => {
      const setting = await GlobalSetting.findOne({ key: SERVICE_COSTS_KEY }).lean();
      if (!setting || !setting.value) {
        return {
          ...DEFAULT_COSTS,
          updatedAt: null,
          updatedBy: null,
        };
      }
      const normalized = normalizeCostsPayload(setting.value);
      return {
        ...normalized,
        updatedAt: setting.updatedAt || null,
        updatedBy: setting.updatedBy || 'admin',
      };
    }, 60);

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error('Error in getServiceCosts:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch service costs',
    });
  }
};

// PUT /api/service-costs
exports.updateServiceCosts = async (req, res) => {
  try {
    const normalized = normalizeCostsPayload(req.body || {});
    const updatedBy = req.user?.email || req.user?.name || 'admin';

    const setting = await GlobalSetting.findOneAndUpdate(
      { key: SERVICE_COSTS_KEY },
      {
        key: SERVICE_COSTS_KEY,
        value: normalized,
        description: 'Global per-reel, per-post, and per-shoot cost configuration',
        updatedBy,
      },
      { upsert: true, new: true, lean: true }
    );

    cache.del(CACHE_KEY);

    return res.status(200).json({
      success: true,
      message: 'Costs updated successfully',
      data: {
        ...normalized,
        updatedAt: setting?.updatedAt || new Date().toISOString(),
        updatedBy,
      },
    });
  } catch (error) {
    console.error('Error in updateServiceCosts:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to update costs',
    });
  }
};
